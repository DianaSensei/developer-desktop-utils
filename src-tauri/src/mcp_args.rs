// Checks a call's arguments against the tool's own `inputSchema`, once for
// every tool and plugin, before the call reaches it.
//
// Without this a misspelt argument was ignored in silence: a tool that takes
// an optional `connectionId` then worked on the connection open in the app
// instead of the one the client meant. What a client clearly meant is put
// right (a number sent as text, an object sent as JSON text, `null` for "not
// given"); anything else is refused with words a model can act on.
//
// Only the part of JSON Schema that DevTool's tools use is known. A keyword
// that is not known is not checked, so a schema can never make a tool
// impossible to call.

use serde_json::{Map, Value};

/// Problems named in one answer. More would not help to fix the call.
const MAX_PROBLEMS: usize = 5;
const MAX_DEPTH: usize = 12;

/// The arguments as the tool gets them, or what is wrong with them.
pub fn check(schema: &Value, args: Value) -> Result<Value, String> {
    let args = match args {
        Value::Null => Value::Object(Map::new()),
        // Some clients send the whole object as JSON text.
        Value::String(text) => match serde_json::from_str(&text) {
            Ok(parsed @ Value::Object(_)) => parsed,
            _ => return Err("The arguments must be a JSON object.".into()),
        },
        other => other,
    };
    let Value::Object(mut args) = args else {
        return Err("The arguments must be a JSON object.".into());
    };
    let known = schema.get("properties").and_then(Value::as_object);
    if known.is_none_or(Map::is_empty) {
        // Nothing to get wrong. Some clients send a made-up argument to tools
        // that take none, since their model needs one to fill in.
        return Ok(Value::Object(if schema.get("additionalProperties") == Some(&Value::Bool(true)) { args } else { Map::new() }));
    }
    let mut problems = Vec::new();
    check_object(schema, &mut args, "", true, 0, &mut problems);
    if problems.is_empty() {
        return Ok(Value::Object(args));
    }
    let more = problems.len().saturating_sub(MAX_PROBLEMS);
    problems.truncate(MAX_PROBLEMS);
    if more > 0 {
        problems.push(format!("and {more} more."));
    }
    Err(format!("Nothing was run. {}", problems.join(" ")))
}

/// `strict`: an unknown name is a mistake unless the schema allows it, rather
/// than only when the schema forbids it.
fn check_object(schema: &Value, object: &mut Map<String, Value>, at: &str, strict: bool, depth: usize, problems: &mut Vec<String>) {
    let empty = Map::new();
    let properties = schema.get("properties").and_then(Value::as_object).unwrap_or(&empty);
    let closed = match schema.get("additionalProperties") {
        Some(Value::Bool(open)) => !open,
        Some(_) => false,
        None => strict,
    };
    let required: Vec<&str> =
        schema.get("required").and_then(Value::as_array).map(|r| r.iter().filter_map(Value::as_str).collect()).unwrap_or_default();

    if closed {
        for name in object.keys().filter(|name| !properties.contains_key(*name)) {
            problems.push(unknown(&path(at, name), name, properties));
        }
    }
    // `null` for an argument that has no null: the client means "not given".
    object.retain(|name, value| !(value.is_null() && properties.get(name).is_some_and(|p| !allows(p, "null"))));
    for name in &required {
        if !object.contains_key(*name) {
            problems.push(format!("\"{}\" is required{}.", path(at, name), describe(properties.get(*name))));
        }
    }
    for (name, value) in object.iter_mut() {
        match properties.get(name) {
            Some(schema) => check_value(schema, value, &path(at, name), depth + 1, problems),
            None => {
                if let Some(schema @ Value::Object(_)) = schema.get("additionalProperties") {
                    check_value(schema, value, &path(at, name), depth + 1, problems);
                }
            }
        }
    }
}

fn check_value(schema: &Value, value: &mut Value, at: &str, depth: usize, problems: &mut Vec<String>) {
    if depth > MAX_DEPTH {
        return;
    }
    if !types(schema).is_empty() && !types(schema).iter().any(|t| is(value, t)) {
        match meant(schema, value) {
            Some(better) => *value = better,
            None => {
                problems.push(format!("\"{at}\" must be {}, not {}.", kinds(schema), kind_of(value)));
                return;
            }
        }
    }
    if let Some(allowed) = schema.get("enum").and_then(Value::as_array) {
        if !allowed.contains(value) {
            let list: Vec<String> = allowed.iter().map(Value::to_string).collect();
            problems.push(format!("\"{at}\" must be one of {}.", list.join(", ")));
            return;
        }
    }
    match value {
        Value::Number(n) => {
            let n = n.as_f64().unwrap_or_default();
            let bound = |key: &str| schema.get(key).and_then(Value::as_f64);
            if bound("minimum").is_some_and(|min| n < min) || bound("maximum").is_some_and(|max| n > max) {
                let range = match (schema.get("minimum"), schema.get("maximum")) {
                    (Some(min), Some(max)) => format!("from {min} to {max}"),
                    (Some(min), None) => format!("at least {min}"),
                    (_, max) => format!("at most {}", max.cloned().unwrap_or_default()),
                };
                problems.push(format!("\"{at}\" must be {range}."));
            }
        }
        Value::Array(items) => {
            let count = |key: &str| schema.get(key).and_then(Value::as_u64);
            if count("minItems").is_some_and(|min| (items.len() as u64) < min) {
                problems.push(format!("\"{at}\" needs at least {} item(s).", count("minItems").unwrap_or_default()));
            }
            if count("maxItems").is_some_and(|max| (items.len() as u64) > max) {
                problems.push(format!("\"{at}\" takes at most {} items; split the rest over more calls.", count("maxItems").unwrap_or_default()));
            }
            if let Some(schema) = schema.get("items").filter(|s| s.is_object()) {
                for (i, item) in items.iter_mut().enumerate() {
                    check_value(schema, item, &format!("{at}[{i}]"), depth + 1, problems);
                    if problems.len() > MAX_PROBLEMS {
                        return;
                    }
                }
            }
        }
        Value::Object(object) => check_object(schema, object, at, false, depth, problems),
        _ => {}
    }
}

fn path(at: &str, name: &str) -> String {
    if at.is_empty() { name.into() } else { format!("{at}.{name}") }
}

/// The schema's `type`, or nothing when it does not say.
fn types(schema: &Value) -> Vec<&str> {
    match schema.get("type") {
        Some(Value::String(t)) => vec![t],
        Some(Value::Array(all)) => all.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    }
}

fn allows(schema: &Value, kind: &str) -> bool {
    let types = types(schema);
    types.is_empty() || types.contains(&kind)
}

fn is(value: &Value, kind: &str) -> bool {
    match kind {
        "string" => value.is_string(),
        "number" => value.is_number(),
        "integer" => value.is_i64() || value.is_u64() || value.as_f64().is_some_and(|n| n.fract() == 0.0),
        "boolean" => value.is_boolean(),
        "object" => value.is_object(),
        "array" => value.is_array(),
        "null" => value.is_null(),
        // A type this file does not know is not checked.
        _ => true,
    }
}

/// The value the client meant, when there is no doubt about it.
fn meant(schema: &Value, value: &Value) -> Option<Value> {
    let types = types(schema);
    match value {
        Value::String(text) => {
            let parsed: Value = serde_json::from_str(text.trim()).ok()?;
            (!parsed.is_null() && types.iter().any(|t| is(&parsed, t))).then_some(parsed)
        }
        Value::Number(_) | Value::Bool(_) if types.contains(&"string") => Some(Value::String(value.to_string())),
        _ => None,
    }
}

fn kinds(schema: &Value) -> String {
    let named: Vec<&str> = types(schema).into_iter().map(kind_name).collect();
    named.join(" or ")
}

fn kind_name(kind: &str) -> &str {
    match kind {
        "string" => "text",
        "number" => "a number",
        "integer" => "a whole number",
        "boolean" => "true or false",
        "object" => "an object",
        "array" => "a list",
        other => other,
    }
}

fn kind_of(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "true or false",
        Value::Number(_) => "a number",
        Value::String(_) => "text",
        Value::Array(_) => "a list",
        Value::Object(_) => "an object",
    }
}

fn describe(schema: Option<&Value>) -> String {
    schema.map(kinds).filter(|k| !k.is_empty()).map(|k| format!(" and must be {k}")).unwrap_or_default()
}

fn unknown(at: &str, name: &str, properties: &Map<String, Value>) -> String {
    let near = properties.keys().filter(|k| alike(k, name)).min_by_key(|k| distance(k, name));
    match near {
        Some(near) => format!("There is no argument \"{at}\"; did you mean \"{near}\"?"),
        None => {
            let names: Vec<&str> = properties.keys().map(String::as_str).collect();
            format!("There is no argument \"{at}\". It takes: {}.", names.join(", "))
        }
    }
}

fn alike(a: &str, b: &str) -> bool {
    let plain = |s: &str| s.to_lowercase().replace(['_', '-'], "");
    let (a, b) = (plain(a), plain(b));
    a == b || (a.len().min(b.len()) >= 3 && (a.contains(&b) || b.contains(&a))) || distance(&a, &b) <= a.len().max(b.len()) / 4
}

/// Levenshtein distance, on names that are a few letters long.
fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().take(64).collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.chars().take(64).enumerate() {
        let mut before = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let next = (before + usize::from(x != *y)).min(row[j] + 1).min(row[j + 1] + 1);
            before = row[j + 1];
            row[j + 1] = next;
        }
    }
    row[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn delete_keys() -> Value {
        json!({
            "type": "object",
            "properties": {
                "keys": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 3 },
                "connectionId": { "type": "string" },
                "db": { "type": "integer", "minimum": 0, "maximum": 15 },
                "force": { "type": "boolean" },
            },
            "required": ["keys"],
        })
    }

    fn refused(schema: &Value, args: Value) -> String {
        check(schema, args).expect_err("should have been refused")
    }

    #[test]
    fn good_arguments_pass_unchanged() {
        let args = json!({ "keys": ["a"], "connectionId": "prod", "db": 3, "force": false });
        assert_eq!(check(&delete_keys(), args.clone()).unwrap(), args);
    }

    #[test]
    fn a_misspelt_argument_is_refused_instead_of_falling_back_to_a_default() {
        let message = refused(&delete_keys(), json!({ "keys": ["a"], "connection": "prod" }));
        assert!(message.starts_with("Nothing was run."), "{message}");
        assert!(message.contains("\"connection\"; did you mean \"connectionId\"?"), "{message}");
        assert!(refused(&delete_keys(), json!({ "keys": ["a"], "connection_id": "p" })).contains("connectionId"));
        assert!(refused(&delete_keys(), json!({ "keys": ["a"], "zzz": 1 })).contains("It takes: keys, connectionId, db, force"));
    }

    #[test]
    fn what_was_clearly_meant_is_put_right() {
        assert_eq!(
            check(&delete_keys(), json!({ "keys": "[\"a\", \"b\"]", "db": "2", "force": "true", "connectionId": null })).unwrap(),
            json!({ "keys": ["a", "b"], "db": 2, "force": true }),
        );
        assert_eq!(check(&delete_keys(), json!({ "keys": [1, true] })).unwrap(), json!({ "keys": ["1", "true"] }));
        assert_eq!(check(&delete_keys(), json!("{\"keys\":[\"a\"]}")).unwrap(), json!({ "keys": ["a"] }));
    }

    #[test]
    fn text_stays_text_even_when_it_looks_like_something_else() {
        let schema = json!({ "properties": { "value": { "type": "string" }, "either": { "type": ["string", "null"] } } });
        let args = json!({ "value": "123", "either": null });
        assert_eq!(check(&schema, args.clone()).unwrap(), args);
    }

    #[test]
    fn wrong_types_ranges_and_missing_arguments_say_what_is_wrong() {
        assert!(refused(&delete_keys(), json!({})).contains("\"keys\" is required and must be a list"));
        assert!(refused(&delete_keys(), json!({ "keys": null })).contains("\"keys\" is required"));
        assert!(refused(&delete_keys(), json!({ "keys": ["a"], "db": 99 })).contains("\"db\" must be from 0 to 15"));
        assert!(refused(&delete_keys(), json!({ "keys": ["a"], "db": 1.5 })).contains("a whole number"));
        assert!(refused(&delete_keys(), json!({ "keys": ["a"], "db": "x" })).contains("must be a whole number, not text"));
        assert!(refused(&delete_keys(), json!({ "keys": [] })).contains("at least 1"));
        assert!(refused(&delete_keys(), json!({ "keys": ["a", "b", "c", "d"] })).contains("at most 3"));
        assert!(refused(&delete_keys(), json!({ "keys": [{}] })).contains("\"keys[0]\" must be text, not an object"));
        assert!(refused(&delete_keys(), json!([1])).contains("must be a JSON object"));
        let access = json!({ "properties": { "access": { "type": "string", "enum": ["read", "off"] } } });
        assert!(refused(&access, json!({ "access": "full" })).contains("one of \"read\", \"off\""));
    }

    #[test]
    fn a_tool_that_takes_nothing_ignores_what_a_client_makes_up() {
        for schema in [json!({ "type": "object", "properties": {} }), json!({ "type": "object" }), json!({ "properties": {}, "additionalProperties": false })] {
            assert_eq!(check(&schema, json!({ "random_string": "x" })).unwrap(), json!({}), "{schema}");
        }
        let open = json!({ "properties": {}, "additionalProperties": true });
        assert_eq!(check(&open, json!({ "a": 1 })).unwrap(), json!({ "a": 1 }));
    }

    #[test]
    fn nested_objects_are_closed_only_when_they_say_so() {
        let schema = |closed: bool| {
            let mut patch = json!({ "type": "object", "properties": { "host": { "type": "string" }, "port": { "type": "integer" } } });
            if closed {
                patch["additionalProperties"] = json!(false);
            }
            json!({ "properties": { "patch": patch } })
        };
        assert_eq!(check(&schema(false), json!({ "patch": { "x": 1 } })).unwrap(), json!({ "patch": { "x": 1 } }));
        assert!(refused(&schema(true), json!({ "patch": { "hosts": "a" } })).contains("\"patch.hosts\"; did you mean \"host\"?"));
        assert_eq!(check(&schema(true), json!({ "patch": "{\"port\":\"1\"}" })).unwrap(), json!({ "patch": { "port": 1 } }));
        let headers = json!({ "properties": { "headers": { "type": "object", "additionalProperties": { "type": "string" } } } });
        assert_eq!(check(&headers, json!({ "headers": { "a": 1 } })).unwrap(), json!({ "headers": { "a": "1" } }));
    }

    #[test]
    fn a_schema_that_says_little_or_nonsense_blocks_nothing() {
        for schema in [json!({ "properties": { "a": {} } }), json!({ "properties": { "a": { "type": "date" } } }), json!({ "properties": { "a": { "type": 5 } } })] {
            assert_eq!(check(&schema, json!({ "a": [1] })).unwrap(), json!({ "a": [1] }), "{schema}");
        }
        assert_eq!(check(&Value::Null, Value::Null).unwrap(), json!({}));
    }

    #[test]
    fn many_problems_are_cut_short() {
        let args: Map<String, Value> = (0..20).map(|i| (format!("wrong{i}"), json!(1))).collect();
        let message = refused(&delete_keys(), Value::Object(args));
        assert!(message.contains("and 16 more."), "{message}");
    }
}
