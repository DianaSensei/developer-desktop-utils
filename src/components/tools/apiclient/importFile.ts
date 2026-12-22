// One entry point for everything the Import dialog takes, so nobody has to say
// up front what kind of file they have. The format comes from the contents:
// a Postman collection, a Postman environment and an OpenAPI spec are all
// usually named `.json`. Pure, so it can be tested without the dialog.

import { importBru, isBrunoFile } from './bruno';
import { parseCurl } from './curl';
import { importEnvironment } from './environments-io';
import { importOpenApi, isOpenApiDocument, parseSpecText } from './openapi';
import { importPostman } from './postman';
import type { ApiRequest, Collection, Environment } from './types';

export type Imported =
  | { kind: 'collection'; collection: Collection; warnings: string[] }
  | { kind: 'environment'; environment: Environment }
  | { kind: 'request'; request: ApiRequest };

export const looksLikeCurl = (text: string) => /^\s*curl\s/.test(text);

const has = (doc: unknown, key: string) =>
  !!doc && typeof doc === 'object' && Array.isArray((doc as Record<string, unknown>)[key]);

/** `name` is the file's name, or empty for pasted text. Throws with a message to show. */
export async function readImport(text: string, name = ''): Promise<Imported> {
  if (looksLikeCurl(text)) {
    const request = parseCurl(text);
    if (!request.url.trim()) throw new Error('That cURL command has no URL.');
    return { kind: 'request', request };
  }
  // A Bruno request is its own block-based text format; the extension decides.
  if (isBrunoFile(name)) return { kind: 'collection', ...importBru(text, name) };

  const doc = await parseSpecText(text);
  if (isOpenApiDocument(doc)) return { kind: 'collection', ...importOpenApi(doc) };
  if (has(doc, 'item')) return { kind: 'collection', ...importPostman(text) };
  if (has(doc, 'values') || (doc as { __devtoolEnvironment?: boolean } | null)?.__devtoolEnvironment) {
    return { kind: 'environment', environment: importEnvironment(text) };
  }
  throw new Error(`${name || 'This text'} is not a Postman collection or environment, an OpenAPI/Swagger spec, a Bruno request, or a cURL command.`);
}
