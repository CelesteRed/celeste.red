// Background tiles, generated at build time: /img/bg-back.svg and /img/bg-front.svg.
import type { APIRoute, GetStaticPaths } from "astro";
import { back, front } from "../../lib/backdrop";

export const getStaticPaths: GetStaticPaths = () => [
  { params: { layer: "back" }, props: { svg: back.svg } },
  { params: { layer: "front" }, props: { svg: front.svg } },
];

export const GET: APIRoute = ({ props }) => new Response(props.svg as string, { headers: { "content-type": "image/svg+xml" } });
