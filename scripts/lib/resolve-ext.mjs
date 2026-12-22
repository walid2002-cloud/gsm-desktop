// Permet aux scripts Node d'importer le code client, écrit pour Vite (imports sans extension).
import { register } from 'node:module';

const hook = `
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (/^\\.{1,2}\\//.test(specifier) && !/\\.[cm]?jsx?$/.test(specifier)) {
      for (const ext of ['.js', '/index.js']) {
        try {
          return await next(specifier + ext, context);
        } catch {}
      }
    }
    throw error;
  }
}`;

register(`data:text/javascript,${encodeURIComponent(hook)}`);
