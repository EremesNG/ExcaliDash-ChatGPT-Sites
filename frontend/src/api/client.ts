import axios, { type AxiosError } from "axios";
import { translateCurrent, type TranslationKey } from "../i18n";
import { en } from "../i18n/registry";

export const API_URL = import.meta.env.VITE_API_URL || "/api";

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
});

export { default as axios } from "axios";
export const isAxiosError = axios.isAxiosError;

// The Sites Worker answers errors with a stable `code`. Put the translated text
// in `message`, the field every caller already shows.
export const localizeApiError = async (error: AxiosError): Promise<never> => {
  const { response } = error;
  // `responseType: "blob"` also turns JSON error bodies into Blobs.
  if (typeof Blob !== "undefined" && response?.data instanceof Blob) {
    try {
      response.data = JSON.parse(await response.data.text());
    } catch {
      // Not JSON: callers fall back to their own message.
    }
  }
  const data = response?.data;
  if (data && typeof data === "object" && "code" in data) {
    const key = `errors.${String(data.code)}`;
    if (Object.hasOwn(en, key)) {
      Object.assign(data, { message: translateCurrent(key as TranslationKey) });
    }
  }
  return Promise.reject(error);
};

api.interceptors.response.use(undefined, localizeApiError);
