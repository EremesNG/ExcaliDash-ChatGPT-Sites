import { useTheme } from "../context/ThemeContext";

// Same filters as `.dark .drawing-preview` in index.css, which cannot reach
// inside an <img>: invert the drawing and undo it for its photos.
const DARK_FILTER = "invert(93%) hue-rotate(180deg)";
const DARK_PHOTO_STYLE =
  '<style>[data-preview-raster="true"]{filter:invert(100%) hue-rotate(180deg) saturate(1.25)}</style>';

/** The Worker does not sanitize SVG markup; an <img> isolates it. */
export const SitesPreviewImage = ({
  svg,
  className,
}: {
  svg: string;
  className: string;
}) => {
  const isDark = useTheme().theme === "dark";
  const markup = isDark
    ? svg.replace(/<\/svg>\s*$/, `${DARK_PHOTO_STYLE}</svg>`)
    : svg;
  return (
    <img
      className={className}
      alt=""
      style={isDark ? { filter: DARK_FILTER } : undefined}
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`}
    />
  );
};
