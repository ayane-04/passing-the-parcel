import type { TuneId } from "../../shared/protocol.ts";

export const REGIONS: Record<string, string> = { cmh: "US East (Ohio)", fra: "Frankfurt" };

export const TUNE_TITLES: Record<TuneId, string> = {
  jingle: "Jingle Bells",
  deck: "Deck the Halls",
  wish: "We Wish You a Merry Christmas",
  auld: "Auld Lang Syne",
};

export const IDEAS = [
  "Tell us the best meal you had this year.",
  "Do your best impression of me. Everyone guesses who wrote this.",
  "Sing the first line of the song you'd pick for karaoke.",
  "What's one thing you'd like to get better at next year?",
  "Say something nice about the person on your left.",
  "Tell us about a time you laughed so much you cried.",
  "Name three things in this room that are older than you.",
  "Pick someone to answer any question you ask them.",
  "Talk like a news reader until the next layer comes off.",
  "Share the most useful thing anyone taught you this year.",
  "You get to choose dessert next time.",
  "Tell us which film you could watch every December.",
];

export const PLACEHOLDER_PRIZES = ["The last slice of cake", "A box of chocolates on the shelf", "First pick of the leftovers", "The best seat on the sofa"];
