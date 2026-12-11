import type { ConfiguredDomain } from "./caddy";

export const DEMO_DOMAINS: ConfiguredDomain[] = [
  {
    id: "studio.atelier.dev",
    label: "studio.atelier.dev",
    hosts: ["studio.atelier.dev"],
    listen: [":443"],
    serverNames: ["srv0"],
    handlerTypes: ["php", "file_server"],
    target: "root /app/sites/atelier/public",
    rootPath: "/app/sites/atelier/public",
    siteFolder: "atelier",
    upstreams: [],
    routeCount: 1,
  },
  {
    id: "docs.franken.io",
    label: "docs.franken.io",
    hosts: ["docs.franken.io"],
    listen: [":443"],
    serverNames: ["srv0"],
    handlerTypes: ["file_server"],
    target: "root /app/sites/docs/public",
    rootPath: "/app/sites/docs/public",
    siteFolder: "docs",
    upstreams: [],
    routeCount: 1,
  },
  {
    id: "shop.verve.co",
    label: "shop.verve.co",
    hosts: ["shop.verve.co"],
    listen: [":443"],
    serverNames: ["srv0"],
    handlerTypes: ["php", "file_server"],
    target: "root /app/sites/verve/public",
    rootPath: "/app/sites/verve/public",
    siteFolder: "verve",
    upstreams: [],
    routeCount: 1,
  },
  {
    id: "api.pulse.dev",
    label: "api.pulse.dev",
    hosts: ["api.pulse.dev"],
    listen: [":443"],
    serverNames: ["srv0"],
    handlerTypes: ["reverse_proxy"],
    target: "upstream pulse-api:8080",
    rootPath: null,
    siteFolder: null,
    upstreams: ["pulse-api:8080"],
    routeCount: 1,
  },
  {
    id: "journal.north.press",
    label: "journal.north.press",
    hosts: ["journal.north.press"],
    listen: [":443"],
    serverNames: ["srv0"],
    handlerTypes: ["php", "file_server"],
    target: "root /app/sites/journal/public",
    rootPath: "/app/sites/journal/public",
    siteFolder: "journal",
    upstreams: [],
    routeCount: 1,
  },
];

export const DEMO_GALLERY_DATA = {
  caddyOnline: true,
  caddyError: null,
  domains: DEMO_DOMAINS,
  siteCount: 4,
};

export function getDemoPreviewUrl(domainId: string): string {
  return `/login-previews/${encodeURIComponent(domainId)}.png`;
}
