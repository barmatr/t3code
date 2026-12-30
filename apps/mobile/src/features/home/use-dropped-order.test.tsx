import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { useDroppedOrder } from "./use-dropped-order";

it("shows a drop until the official order changes, and never again after that", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let current: ReturnType<typeof useDroppedOrder<{ key: string }>>;
  function Probe(props: { keys: string }) {
    current = useDroppedOrder(props.keys.split("").map((key) => ({ key })));
    return null;
  }
  const render = (keys: string) => act(async () => root.render(<Probe keys={keys} />));
  const shown = () => current[0].map((scope) => scope.key).join("");

  await render("AB");
  await act(async () => current[1](["B", "A"]));
  expect(shown()).toBe("BA");
  await render("BA");
  expect(shown()).toBe("BA");
  // An environment comes back and puts the official order where it was before the drop.
  await render("AB");
  expect(shown()).toBe("AB");

  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
