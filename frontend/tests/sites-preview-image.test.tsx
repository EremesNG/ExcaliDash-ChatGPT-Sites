import { create } from "react-test-renderer";
import { beforeEach, expect, it, vi } from "vitest";
import { SitesPreviewImage } from "../src/components/SitesPreviewImage";

const theme = vi.hoisted(() => ({ current: "light" }));
vi.mock("../src/context/ThemeContext", () => ({
  useTheme: () => ({ theme: theme.current }),
}));

const svg = '<svg><image data-preview-raster="true"/></svg>';
const render = () => {
  const { src, style } = create(
    <SitesPreviewImage className="" svg={svg} />,
  ).root.findByType("img").props;
  return { markup: decodeURIComponent(src.split(",").slice(1).join(",")), style };
};

beforeEach(() => {
  theme.current = "light";
});

it("shows the stored preview unchanged in the light theme", () => {
  expect(render()).toEqual({ markup: svg, style: undefined });
});

it("inverts the drawing but not its photos in the dark theme", () => {
  theme.current = "dark";
  const { markup, style } = render();
  expect(style).toEqual({ filter: "invert(93%) hue-rotate(180deg)" });
  expect(markup).toMatch(/\[data-preview-raster="true"\]\{filter:invert\(100%\).*<\/style><\/svg>$/);
});
