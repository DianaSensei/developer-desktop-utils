// One-click snippets for the script editors, written with the `pm.*` API that
// people coming from Postman already know. `dt`/`req`/`res` do the same things
// (see runtime.ts); both run in every script here.

export interface ScriptSnippet {
  label: string;
  code: string;
}

const GET_VARIABLE: ScriptSnippet = {
  label: 'Get an environment variable',
  code: `const token = pm.environment.get('token');`,
};

export const PRE_REQUEST_SNIPPETS: ScriptSnippet[] = [
  GET_VARIABLE,
  {
    label: 'Set an environment variable',
    code: `pm.environment.set('timestamp', Date.now());`,
  },
  {
    label: 'Set a collection variable',
    code: `pm.collectionVariables.set('name', 'value');`,
  },
  {
    label: 'Set a request header',
    code: `pm.request.headers.upsert({ key: 'X-Trace-Id', value: Date.now().toString() });`,
  },
];

export const POST_RESPONSE_SNIPPETS: ScriptSnippet[] = [
  {
    label: 'Status code is 200',
    code: `pm.test('Status code is 200', () => {\n  pm.response.to.have.status(200);\n});`,
  },
  {
    label: 'Response time is below 500 ms',
    code: `pm.test('Response time is below 500 ms', () => {\n  pm.expect(pm.response.responseTime).to.be.below(500);\n});`,
  },
  {
    label: 'JSON body has a value',
    code: `pm.test('id is 1', () => {\n  const json = pm.response.json();\n  pm.expect(json.id).to.eql(1);\n});`,
  },
  {
    label: 'Body contains text',
    code: `pm.test('Body contains text', () => {\n  pm.expect(pm.response.text()).to.include('text to find');\n});`,
  },
  {
    label: 'Content-Type header is present',
    code: `pm.test('Content-Type is present', () => {\n  pm.response.to.have.header('Content-Type');\n});`,
  },
  {
    label: 'Save a value from the response',
    code: `pm.environment.set('token', pm.response.json().token);`,
  },
  GET_VARIABLE,
];

// Appends a snippet to the current script text (a blank line between them if
// there's already something there) — the editors here have no imperative
// cursor-insert API (CodeSurface doesn't expose a ref), so this is simpler
// than true at-cursor insertion but covers the common case: reaching for a
// snippet on a mostly-empty or already-linear script.
export function appendSnippet(current: string, snippet: ScriptSnippet): string {
  return current.trim() ? `${current}\n\n${snippet.code}` : snippet.code;
}
