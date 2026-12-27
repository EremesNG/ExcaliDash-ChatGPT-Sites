import { useEffect, useState, type ReactNode } from "react";
import { PencilRuler } from "lucide-react";
import { getEditorStatus, type EditorStatus } from "../../api/system";
import { useLocale } from "../../context/useLocale";
import { formatDateTime } from "../../i18n/format";
import type { Locale } from "../../i18n";
import { SettingsRow } from "./SettingsRow";

type EditorCheck =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; editor: EditorStatus };

const dateSuffix = (iso: string, locale: Locale) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const formatted = formatDateTime(date, locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  return ` · ${formatted}`;
};

const CommitLink = ({ sha, label }: { sha: string; label: string }) => {
  const { t } = useLocale();
  return (
    <a
      href={`https://github.com/excalidraw/excalidraw/commit/${encodeURIComponent(sha)}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("sites.editor.commitLink", { commit: label })}
      className="font-bold text-indigo-600 underline underline-offset-2 dark:text-indigo-400"
    >
      {label}
    </a>
  );
};

const CheckDescription = ({ check }: { check: EditorCheck }): ReactNode => {
  const { t, locale } = useLocale();
  if (check.state === "loading") return t("sites.editor.checking");
  if (check.state === "failed") return t("sites.editor.failed");

  const { pinned, upstream, status } = check.editor;
  const pinnedLink = <CommitLink sha={pinned.commit} label={pinned.shortCommit} />;
  if (!upstream || status === "unavailable") {
    return <>{t("sites.editor.unavailable")} {pinnedLink}</>;
  }
  if (status === "match") {
    return (
      <>
        {t("sites.editor.match")} {pinnedLink}
        {dateSuffix(pinned.releasedAt, locale)}
      </>
    );
  }
  const upstreamBuild = (
    <>
      (<CommitLink sha={upstream.shortCommit} label={upstream.shortCommit} />
      {dateSuffix(upstream.releasedAt, locale)})
    </>
  );
  if (status === "newer") {
    return (
      <>
        {t("sites.editor.newer")} {upstreamBuild} ·{" "}
        <span className="font-bold text-amber-700 dark:text-amber-400">
          {t("sites.editor.update")}
        </span>
      </>
    );
  }
  return <>{t("sites.editor.different")} {upstreamBuild}</>;
};

export const EditorStatusRow = ({ active }: { active: boolean }) => {
  const { t } = useLocale();
  const [check, setCheck] = useState<EditorCheck>({ state: "loading" });

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    getEditorStatus().then(
      (editor) => {
        if (!cancelled) setCheck({ state: "ready", editor });
      },
      () => {
        if (!cancelled) setCheck({ state: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [active]);

  return (
    <SettingsRow
      icon={<PencilRuler size={20} />}
      tileClassName="bg-indigo-400"
      title={t("sites.editor.title")}
      description={<span role="status"><CheckDescription check={check} /></span>}
    >
      <span className="ui-count">
        {import.meta.env.VITE_EXCALIDRAW_VERSION || t("settings.unknownVersion")}
      </span>
    </SettingsRow>
  );
};
