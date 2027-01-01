import { describe, expect, it } from "vite-plus/test";

import { anyServerAnswersWrapped } from "./wrapped-servers";

const server = (wrappedHistory?: boolean) => ({
  serverConfig: {
    environment: { capabilities: wrappedHistory === undefined ? {} : { wrappedHistory } },
  },
});

describe("anyServerAnswersWrapped", () => {
  it("hides Wrapped while every server is older, or unknown", () => {
    expect(anyServerAnswersWrapped([])).toBe(false);
    expect(anyServerAnswersWrapped([server(), { serverConfig: null }, server(false)])).toBe(false);
  });

  it("offers it as soon as one server answers it", () => {
    expect(anyServerAnswersWrapped([server(), server(true)])).toBe(true);
  });
});
