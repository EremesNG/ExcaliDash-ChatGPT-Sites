import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_ERROR_CODES } from "../../server/error-codes";
import { localizeApiError } from "../src/api/client";
import { GridStepSelector } from "../src/components/GridStepSelector";
import { ShareCollectionModal, ShareModal } from "../src/components/SitesShareNotice";
import { UserAvatar } from "../src/components/UserAvatar";
import {
  LOCALES,
  setCurrentLocale,
  SUPPORTED_LOCALES,
  translate,
  type TranslationKey,
} from "../src/i18n";
import { en as sitesMessages } from "../src/i18n/sites/en";
import { Profile } from "../src/pages/Profile";
import { Settings } from "../src/pages/Settings";
import { EditorStatusRow } from "../src/pages/settings/EditorStatusRow";
import { getApiErrorMessage } from "../src/utils/getApiErrorMessage";
import { LocaleTestProvider } from "./helpers/locale";

const state = vi.hoisted(() => ({
  authMode: "oidc_enforced",
  editor: vi.fn(),
  listApiKeys: vi.fn(async () => []),
  // One stable function: hooks list these setters as effect dependencies.
  noop: () => {},
  user: { id: "u1", name: "Ana", email: "ana@example.test", role: "USER" },
}));
vi.mock("react-dom", () => ({ createPortal: (children: React.ReactNode) => children }));
vi.mock("react-router-dom", () => ({ useNavigate: () => state.noop }));
vi.mock("sonner", () => ({ Toaster: () => null, toast: {} }));
vi.mock("@excalidraw/excalidraw", () => ({ exportScene: vi.fn(), languages: [] }));
vi.mock("../src/api", async (original) => ({
  ...(await original<typeof import("../src/api")>()),
  getCollections: vi.fn(async () => []),
  getUpdateInfo: vi.fn(async () => ({ outboundEnabled: false })),
  listApiKeys: state.listApiKeys,
}));
vi.mock("../src/api/system", () => ({ getEditorStatus: state.editor }));
vi.mock("../src/components/Layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("../src/context/AuthContext", () => ({
  useAuth: () => ({ user: state.user, authEnabled: true, authMode: state.authMode }),
}));
vi.mock("../src/context/PreferencesContext", () => ({
  usePreference: (_key: string, fallback: unknown) => [fallback, state.noop],
}));
vi.mock("../src/context/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: state.noop }),
}));

let renderer: ReactTestRenderer | undefined;
const textOf = (node: ReactTestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");
const mount = async (children: React.ReactNode, language = "es-ES") => {
  await act(async () => {
    renderer = create(<LocaleTestProvider language={language}>{children}</LocaleTestProvider>);
  });
  return renderer!.root;
};
beforeEach(() => {
  vi.stubGlobal("document", {
    body: { style: {} }, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    location: { origin: "https://site.example" },
  }));
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  state.authMode = "oidc_enforced";
  setCurrentLocale("en");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Sites messages", () => {
  const keys = Object.keys(sitesMessages) as TranslationKey[];
  const parameters = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

  it("has a message for every Worker error code, and none left over", () => {
    expect(keys.filter((key) => key.startsWith("errors.")).sort()).toEqual(
      [...new Set(Object.values(API_ERROR_CODES))].map((code) => `errors.${code}`).sort(),
    );
  });

  it.each(SUPPORTED_LOCALES)("is complete in %s", (locale) => {
    for (const key of keys) {
      const text = translate(locale, key);
      expect(text, key).toBeTruthy();
      expect(parameters(text), key).toEqual(parameters(translate("en", key)));
    }
  });
});

describe("Worker errors", () => {
  const failure = (data: unknown) =>
    new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
      data, status: 409, statusText: "", headers: {}, config: {} as never,
    });
  const shown = async (data: unknown) => {
    const error = failure(data);
    await expect(localizeApiError(error)).rejects.toBe(error);
    return getApiErrorMessage(error, "fallback");
  };
  const conflict = { error: "Drawing is no longer in Trash", code: "DRAWING_NOT_TRASHED" };

  it("are shown in the current language, also from a blob response", async () => {
    setCurrentLocale("es");
    const expected = translate("es", "errors.DRAWING_NOT_TRASHED");
    expect(expected).not.toBe(conflict.error);
    expect(await shown({ ...conflict })).toBe(expected);
    expect(await shown(new Blob([JSON.stringify(conflict)]))).toBe(expected);
  });

  it("keep the response untouched without a known code", async () => {
    const data = { error: "Proxy error", code: "toString" };
    await shown(data);
    expect(data).toEqual({ error: "Proxy error", code: "toString" });
  });
});

describe("Sites interface in Spanish", () => {
  it.each([
    ["sites.share.drawingNotice", <ShareModal key="d" drawingId="d" drawingName="D" isOpen onClose={() => {}} />],
    ["sites.share.collectionNotice", <ShareCollectionModal key="c" collectionId="c" collectionName="C" isOpen onClose={() => {}} />],
  ] as const)("replaces sharing with %s", async (key, modal) => {
    const root = await mount(modal);
    expect(textOf(root)).toContain(translate("es", "sites.share.title"));
    expect(textOf(root)).toContain(translate("es", key));
  });

  it("labels the avatar and the grid step", async () => {
    const root = await mount(<><UserAvatar name="Ana" /><GridStepSelector gridStep={5} onChange={() => {}} /></>);
    expect(root.findByProps({ role: "img" }).props["aria-label"]).toBe("Foto de perfil de Ana");
    expect(root.findByProps({ "aria-label": translate("es", "sites.grid.step") }).props.value).toBe(5);
  });

  it("reports a newer excalidraw.com build with its UTC release date", async () => {
    state.editor.mockResolvedValue({
      pinned: { version: "0.18.0-6917251", commit: "69172518099dde53f96febec45971759576f4c3a", shortCommit: "6917251", releasedAt: "2026-12-17T16:49:23Z" },
      upstream: { version: "x", shortCommit: "a1b2c3d", releasedAt: "2026-12-18T00:30:00Z" },
      status: "newer", checkedAt: "2026-12-18T08:00:00Z", sourceUrl: "https://excalidraw.com/version.json",
    });
    const root = await mount(<EditorStatusRow active />);
    expect(textOf(root)).toContain(translate("es", "sites.editor.newer"));
    expect(textOf(root)).toContain("18 dic 2026");
  });

  it("offers every language and no API keys in Settings", async () => {
    const root = await mount(<Settings />);
    const language = root.findByProps({ "aria-label": translate("es", "settings.language") });
    expect(language).toBeDefined();
    expect(Object.values(LOCALES).map(({ label }) => label)).toEqual([
      "English", "Français", "Español", "Deutsch", "日本語", "简体中文",
    ]);
    expect(state.listApiKeys).not.toHaveBeenCalled();
  });

  it("keeps upstream's API keys outside Sites-managed authentication", async () => {
    state.authMode = "local";
    await mount(<Settings />);
    expect(state.listApiKeys).toHaveBeenCalledOnce();
  });

  it("offers only the name to edit in Profile", async () => {
    const root = await mount(<Profile />);
    expect(root.findAllByType("input").map(({ props }) => props.id)).toEqual(["name"]);
    expect(root.findAllByType("button")).toHaveLength(1);
  });
});
