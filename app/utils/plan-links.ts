export function createPlanLink(planId: string, key: string, pathname = `/plans/${planId}`) {
  // The localhost base only parses the relative path/query and is discarded from the result.
  const link = new URL(pathname, "http://localhost");
  link.hash = `key=${key}`;
  return `${link.pathname}${link.search}${link.hash}`;
}

export function createShareLink(planId: string, key: string, pathname = `/plans/${planId}`) {
  const origin = import.meta.client ? globalThis.location.origin : "http://localhost";
  return new URL(createPlanLink(planId, key, pathname), origin).toString();
}
