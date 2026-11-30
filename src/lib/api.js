// The app's HTTP client. It keeps the same shape as the original axios instance, but every
// request is answered by the in-browser backend (src/lib/mock) instead of a server.

import { handle } from './mock/index.js';

const clone = (value) => value;

function readForm(form) {
  const body = {};
  for (const [key, value] of form.entries()) body[key] = value;
  return body;
}

async function send(method, url, data, config = {}) {
  let body = data;
  const isForm = typeof FormData !== 'undefined' && data instanceof FormData;
  if (isForm) body = readForm(data);
  try {
    const { status, data: payload } = await handle(method, url, { params: config.params, data: body });
    if (isForm && config.onUploadProgress) {
      const size = body.file?.size || 1;
      config.onUploadProgress({ loaded: size, total: size });
    }
    return { status, data: clone(payload), config: { url } };
  } catch (error) {
    const status = error?.status || 500;
    if (!error?.status) console.error(error);
    const message = error?.status ? error.message : 'Something went wrong. Please try again.';
    const failure = Object.assign(new Error(message), { response: { status, data: { message } }, config: { url } });
    if (status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new CustomEvent('chattime:unauthorized'));
    throw failure;
  }
}

export const api = {
  get: (url, config) => send('GET', url, undefined, config),
  delete: (url, config) => send('DELETE', url, config?.data, config),
  post: (url, data, config) => send('POST', url, data, config),
  put: (url, data, config) => send('PUT', url, data, config),
  patch: (url, data, config) => send('PATCH', url, data, config),
};

export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (error?.response?.data?.message) return error.response.data.message;
  if (error?.message && error.ok === false) return error.message;
  return fallback;
}

export async function uploadFile(url, file, fields = {}, onProgress) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('file', file);
  const response = await api.post(url, form, {
    onUploadProgress: (event) => onProgress?.(event.total ? Math.round((event.loaded / event.total) * 100) : 0),
  });
  return response.data;
}
