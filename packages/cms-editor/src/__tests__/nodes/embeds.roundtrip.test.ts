// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import type { AnyExtension } from "@tiptap/core";
import { roundTrip, topLevelTypes } from "../helpers";
import { BlockMarker } from "../../nodes/block-marker";
import { VideoEmbed } from "../../nodes/video";
import { AudioEmbed } from "../../nodes/audio";
import { InteractiveEmbed } from "../../nodes/interactive";
import { MapEmbed } from "../../nodes/map";
import { FileAttachment } from "../../nodes/file";
import { SnippetEmbed } from "../../nodes/snippet";
import { SvgEmbed } from "../../nodes/svg";
import { ResizableImage } from "../../nodes/image";

// F213.2 AC1 — every embed form cms-admin stores must survive load → save byte for byte.

const NODE: Record<string, AnyExtension> = {
  block: BlockMarker, video: VideoEmbed, audio: AudioEmbed, interactive: InteractiveEmbed,
  map: MapEmbed, file: FileAttachment, snippet: SnippetEmbed, svg: SvgEmbed, image: ResizableImage,
};

/** The ProseMirror node name each extension registers. */
const TYPE: Record<keyof typeof NODE, string> = {
  block: "blockMarker", video: "videoEmbed", audio: "audioEmbed", interactive: "interactiveEmbed",
  map: "mapEmbed", file: "fileAttachment", snippet: "snippetEmbed", svg: "svgEmbed", image: "image",
};

const FIXTURES: Array<[node: keyof typeof NODE, label: string, md: string]> = [
  ["block", "block marker", "[block:hero-cta]"],
  ["video", "video, plain", "[video:https://www.youtube.com/watch?v=abc123]"],
  ["video", "video with start, width, align", "[video:https://www.youtube.com/watch?v=abc123|start:30|width:60%|align:left]"],
  ["audio", "audio", '<audio controls src="/uploads/audio/intro.mp3"></audio>'],
  ["interactive", "interactive, minimal", "!!INTERACTIVE[abc123|]"],
  ["interactive", "interactive with title and layout", "!!INTERACTIVE[abc123|My chart|align:left|width:640|height:480]"],
  ["map", "map", "!!MAP[Aalborg, Denmark|14]"],
  ["file", "file attachment", "!!FILE[/uploads/files/report.pdf|report.pdf|1.2 MB]"],
  ["snippet", "snippet", "{{snippet:footer-note}}"],
  ["svg", "svg, no caption", "{{svg:logo-mark}}"],
  ["svg", "svg with caption", "{{svg:logo-mark|The mark, 2026}}"],
  ["image", "image", "![A harbour](/uploads/harbour.jpg)"],
  ["image", "image floated with width", '![A harbour](/uploads/harbour.jpg "float:left|width:300px")'],
  ["image", "image with width only", '![A harbour](/uploads/harbour.jpg "width:50%")'],
];

describe("embed nodes — markdown round trip", () => {
  it.each(FIXTURES)("%s: %s", (node, _label, md) => {
    const ext = NODE[node] as AnyExtension;
    const doc = `Before.\n\n${md}\n\nAfter.`;
    expect(roundTrip(doc, [ext]).trimEnd()).toBe(doc);
    // …and it round-tripped AS the node, not as a plain paragraph that would pass trivially.
    expect(topLevelTypes(doc, [ext])).toContain(TYPE[node]);
  });

  it("negative control: without its node the embed is only a paragraph", () => {
    const md = "Before.\n\n{{snippet:footer-note}}\n\nAfter.";
    expect(topLevelTypes(md, [])).not.toContain("snippetEmbed");
    expect(topLevelTypes(md, [SnippetEmbed])).toContain("snippetEmbed");
  });
});
