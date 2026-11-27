// Buddy speech-bubble states (must match MESSAGE_STATES in server/users.mjs).
import type { MessageState } from "../scripts/buddies";

export const MESSAGE_LABELS: readonly (readonly [state: MessageState, label: string, placeholder: string])[] = [
  ["click", "When someone clicks it", "hi there!"],
  ["grab", "When it's picked up", "put me down!!"],
  ["throw", "When it's thrown", "wheeeee"],
  ["land", "After a hard landing", "ow..."],
  ["walk", "Now and then while walking", "just vibing"],
  ["climb", "Now and then while climbing", "almost there"],
  ["idle", "Now and then while standing", "nice portfolio huh"],
];
