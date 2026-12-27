import React from "react";
import { Lock } from "lucide-react";
import { useLocale } from "../context/useLocale";
import type { TranslationKey } from "../i18n";
import { Modal } from "./Modal";
import type { ShareCollectionModal as UpstreamShareCollectionModal } from "./ShareCollectionModal";
import type { ShareModal as UpstreamShareModal } from "./ShareModal";

// A personal Site has no external sharing. These take the place of upstream's
// share dialogs, which stay unmodified in ShareModal and ShareCollectionModal.
const ShareNotice: React.FC<{
  message: TranslationKey;
  isOpen: boolean;
  onClose: () => void;
}> = ({ message, isOpen, onClose }) => {
  const { t } = useLocale();
  if (!isOpen) return null;
  return (
    <Modal
      title={t("sites.share.title")}
      icon={<Lock size={18} />}
      tileClassName="bg-indigo-400"
      onClose={onClose}
      footer={
        <button onClick={onClose} className="ui-button-primary px-5">
          {t("common.done")}
        </button>
      }
    >
      <p className="text-sm font-medium text-slate-600 dark:text-neutral-300">
        {t(message)}
      </p>
    </Modal>
  );
};

export const ShareModal: typeof UpstreamShareModal = ({ isOpen, onClose }) => (
  <ShareNotice
    message="sites.share.drawingNotice"
    isOpen={isOpen}
    onClose={onClose}
  />
);

export const ShareCollectionModal: typeof UpstreamShareCollectionModal = ({
  isOpen,
  onClose,
}) => (
  <ShareNotice
    message="sites.share.collectionNotice"
    isOpen={isOpen}
    onClose={onClose}
  />
);
