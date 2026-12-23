import {
  createThreadGuestRequestAtoms,
  createThreadInputMarkerAtoms,
} from "@t3tools/client-runtime/state/threads";
import { connectionAtomRuntime } from "../connection/runtime";

export const threadInputMarkerAtom = createThreadInputMarkerAtoms(connectionAtomRuntime);
export const threadGuestRequestAtom = createThreadGuestRequestAtoms(connectionAtomRuntime);
