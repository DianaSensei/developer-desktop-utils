// MCP tools of McpUtilityBridge.tsx, by the tool whose access level gates
// them. Kept in sync by hand with the handlers in ./tools/*McpBridge.ts and
// ./mcpUtilityHandlers.ts; mcpCatalogue.test.ts checks the names.
import { withHints, type McpToolDef } from '@/lib/mcpBridge';
import { DNS_RECORD_TYPES, DOH_PROVIDERS } from '@/lib/network';

const CODEC_TOOLS: McpToolDef[] = [
  {
            "name": "codec_encode",
            "description": "Encode text with a codec. `algorithm` is one of: base64, base62, rot13, url, html, quoted-printable, huffman, rle, morse, punycode, hex, octal, binary, decimal.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["base64", "base62", "rot13", "url", "html", "quoted-printable", "huffman", "rle", "morse", "punycode", "hex", "octal", "binary", "decimal"] }
                },
                "required": ["text", "algorithm"]
            }
        },
        {
            "name": "codec_decode",
            "description": "Decode text with a codec — same `algorithm` list as codec_encode.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["base64", "base62", "rot13", "url", "html", "quoted-printable", "huffman", "rle", "morse", "punycode", "hex", "octal", "binary", "decimal"] }
                },
                "required": ["text", "algorithm"]
            }
        },
        {
            "name": "hash_compute",
            "description": "Hash text. Omit `algorithm` to get every algorithm at once (md5, ripemd160, sha1, sha224, sha256, sha384, sha512, sha3-256, sha3-512, keccak-256), as { algorithm: hash }; pass one to get just that hash as { algorithm, hash }.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["md5", "ripemd160", "sha1", "sha224", "sha256", "sha384", "sha512", "sha3-256", "sha3-512", "keccak-256"] },
                    "upperHex": { "type": "boolean" }
                },
                "required": ["text"]
            }
        },
        {
            "name": "hash_hmac",
            "description": "Compute an HMAC. `algorithm` is one of: md5, ripemd160, sha1, sha224, sha256, sha384, sha512 (SHA-3 has no dedicated per-length HMAC function, so it's excluded here, same as the UI).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "key": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["md5", "ripemd160", "sha1", "sha224", "sha256", "sha384", "sha512"] },
                    "upperHex": { "type": "boolean" }
                },
                "required": ["text", "key", "algorithm"]
            }
        },
        {
            "name": "encrypt_text",
            "description": "Encrypt text with a passphrase. `algorithm`: \"aes-gcm\" is recommended (PBKDF2-SHA256 600k-round key stretching, authenticated, random salt+IV) — the rest (aes-cbc/ctr/ecb/cfb/ofb, tripledes, rabbit) exist for crypto-js interop only (weak key stretching, unauthenticated; aes-ecb also leaks plaintext structure). `key` is supplied by the caller — never read from the app's own saved passphrase.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "key": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["aes-gcm", "aes-cbc", "aes-ctr", "aes-ecb", "aes-cfb", "aes-ofb", "tripledes", "rabbit"] }
                },
                "required": ["text", "key", "algorithm"]
            }
        },
        {
            "name": "decrypt_text",
            "description": "Decrypt text encrypted with encrypt_text (or, for the crypto-js algorithms, anything crypto-js itself produced). `algorithm` must match what encrypted it.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "ciphertext": { "type": "string" },
                    "key": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["aes-gcm", "aes-cbc", "aes-ctr", "aes-ecb", "aes-cfb", "aes-ofb", "tripledes", "rabbit"] }
                },
                "required": ["ciphertext", "key", "algorithm"]
            }
        },
];

const JWT_TOOLS: McpToolDef[] = [
        // ── JWT Debugger — stateless, same McpUtilityBridge.tsx as above,
        // gated by the `jwt` tool id.
        {
            "name": "jwt_decode",
            "description": "Decode a JWT's header and payload, plus `expired`/`notYetValid` computed from exp/nbf. Does NOT check the signature — use jwt_verify for that.",
            "inputSchema": { "type": "object", "properties": { "token": { "type": "string" } }, "required": ["token"] }
        },
        {
            "name": "jwt_verify",
            "description": "Verify a JWT's signature (and optionally iss/aud/sub) with a key you supply. `algorithm` is the one you EXPECT — the token's own `alg` header is never trusted to choose, so a token whose header disagrees is rejected with reason \"alg\". A failed check is a normal result, not an error: returns { valid, reason, message, header, payload }, where reason is one of format/key/alg/signature/expired/nbf/claim. `key` is the shared secret for HS*, or a PEM SPKI public key, X.509 certificate, JWK or JWK Set for the rest. `keyEncoding` says how an HS* secret is written down (utf8 default, base64, base64url, hex) — getting it wrong changes the bytes and fails the signature.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "token": { "type": "string" },
                    "algorithm": { "type": "string", "enum": ["HS256", "HS384", "HS512", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA", "none"] },
                    "key": { "type": "string" },
                    "keyEncoding": { "type": "string", "enum": ["utf8", "base64", "base64url", "hex"] },
                    "issuer": { "type": "string" },
                    "audience": { "type": "string" },
                    "subject": { "type": "string" },
                    "clockTolerance": { "type": "number", "description": "Seconds of leeway on exp/nbf." }
                },
                "required": ["token", "algorithm", "key"]
            }
        },
        {
            "name": "jwt_sign",
            "description": "Sign claims into a JWT. `key` is the shared secret for HS*, or a PEM PKCS#8 private key or private JWK for RS*/PS*/ES*/EdDSA (PKCS#1 \"BEGIN RSA PRIVATE KEY\" is not accepted — convert with `openssl pkcs8 -topk8`). `expiresIn`/`notBefore` take a duration (\"1h\", \"7d\", or plain seconds), never an absolute timestamp. `iat` is set unless issuedAt is false. Algorithm \"none\" produces an UNSIGNED token that proves nothing — only for testing how a server reacts to one.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "payload": { "type": "object", "description": "Claims object. A JSON string is also accepted." },
                    "algorithm": { "type": "string", "enum": ["HS256", "HS384", "HS512", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA", "none"] },
                    "key": { "type": "string" },
                    "keyEncoding": { "type": "string", "enum": ["utf8", "base64", "base64url", "hex"] },
                    "expiresIn": { "type": "string" },
                    "notBefore": { "type": "string" },
                    "kid": { "type": "string" },
                    "issuedAt": { "type": "boolean" }
                },
                "required": ["payload", "algorithm"]
            }
        },
];

const JSON_TOOLS: McpToolDef[] = [
        // ── JSON Formatter — stateless, same McpUtilityBridge.tsx as above,
        // gated by the `json` tool id. All four accept lenient input: single
        // quotes, unquoted object keys, trailing commas, // and /* */
        // comments, and a JSON-string-literal wrapper — same parser the UI
        // itself uses.
        {
            "name": "json_format",
            "description": "Pretty-print JSON (or JSON-ish input — see tool description). `indent` is \"2\" (default), \"4\", or \"tab\"; `quote` is `\"` (default) or `'`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "indent": { "type": "string", "enum": ["2", "4", "tab"] },
                    "quote": { "type": "string", "enum": ["\"", "'"] }
                },
                "required": ["text"]
            }
        },
        {
            "name": "json_minify",
            "description": "Minify JSON (or JSON-ish input) to a single line, no whitespace.",
            "inputSchema": {
                "type": "object",
                "properties": { "text": { "type": "string" }, "quote": { "type": "string", "enum": ["\"", "'"] } },
                "required": ["text"]
            }
        },
        {
            "name": "json_to_string",
            "description": "Minify JSON, then re-encode the result as a single escaped string literal — for embedding a JSON payload inside another string (a shell command, a source file, …).",
            "inputSchema": {
                "type": "object",
                "properties": { "text": { "type": "string" }, "quote": { "type": "string", "enum": ["\"", "'"] } },
                "required": ["text"]
            }
        },
        {
            "name": "json_validate",
            "description": "Check whether input parses (leniently — see tool description). Returns { valid: true } or { valid: false, error }.",
            "inputSchema": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }
        },
];

const DATA_FORMAT = { type: 'string', enum: ['json', 'yaml', 'toml', 'xml', 'properties'] };

const DATA_TOOLS: McpToolDef[] = [
  {
    name: 'data_convert',
    description: 'Convert data between JSON, YAML, TOML, XML and .properties. XML attributes become keys that start with "@_".',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' }, from: DATA_FORMAT, to: DATA_FORMAT, indent: { type: 'integer', minimum: 1, maximum: 8, default: 2 } },
      required: ['text', 'from', 'to'],
    },
  },
];

const TIME_TOOLS: McpToolDef[] = [
  {
    name: 'time_convert',
    description: 'Convert a time to UTC, a time zone and Unix seconds/milliseconds. `time` is a Unix timestamp (s, ms, µs or ns, told apart by size), an ISO/RFC 3339 string, a date, or a clock time today; leave it out for now. `timeZone` is an IANA name such as "Asia/Ho_Chi_Minh" and also says how to read a time that names no zone; it defaults to this computer\'s zone.',
    inputSchema: { type: 'object', properties: { time: { type: 'string' }, timeZone: { type: 'string' } } },
  },
  {
    name: 'cron_next_runs',
    description: 'Work out when a cron expression runs next, in this computer\'s time zone. `flavor` says how to read it: linux (5 fields), spring (6, seconds first, days 0-7 with 0 and 7 = Sunday) or quartz (6 or 7, seconds first, days 1-7 with 1 = Sunday). Without it 5 fields are read as linux, 6 as spring and 7 as quartz.',
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'For example "*/15 9-17 * * MON-FRI"' },
        flavor: { type: 'string', enum: ['linux', 'spring', 'quartz'] },
        count: { type: 'integer', minimum: 1, maximum: 50, default: 5 },
      },
      required: ['expression'],
    },
  },
];

const NETWORK_TOOLS: McpToolDef[] = [
  {
    name: 'list_ports',
    description: 'List the ports that programs on this computer listen on, with process name, pid, project folder, framework and command. Pass `port` to see who uses one port.',
    inputSchema: { type: 'object', properties: { port: { type: 'integer', minimum: 1, maximum: 65535 } } },
  },
  {
    name: 'dns_lookup',
    description: 'Look up the DNS records of a name at a public resolver over HTTPS, past this computer\'s own cache and hosts file. The name goes to that resolver, so do not use it for internal host names. `type` "ALL" asks for all common types; "PTR" takes a name such as 8.8.8.8.in-addr.arpa.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string', enum: [...DNS_RECORD_TYPES, 'ALL'], default: 'A' },
        resolver: { type: 'string', enum: DOH_PROVIDERS.map((p) => p.id), default: 'cloudflare' },
      },
      required: ['name'],
    },
  },
];

const readOnly = (tools: McpToolDef[]) => withHints(tools, { reads: tools.map((t) => t.name), adds: [], outside: ['dns_lookup'] });

export const UTILITY_MCP_TOOLS: Record<string, McpToolDef[]> = {
  base64: readOnly(CODEC_TOOLS),
  jwt: readOnly(JWT_TOOLS),
  json: readOnly(JSON_TOOLS),
  'data-converter': readOnly(DATA_TOOLS),
  'unix-time': readOnly(TIME_TOOLS),
  network: readOnly(NETWORK_TOOLS),
};
