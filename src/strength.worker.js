// Runs the dictionary estimate off the main thread: building the word index
// takes a moment and the lists stay out of the page bundle.
import { dictionaryEstimate } from './dictionaryStrength.js';

self.onmessage = ({ data }) => {
  const { id, args } = data;
  try {
    self.postMessage({ id, ok: true, result: dictionaryEstimate(args.password) });
  } catch {
    self.postMessage({ id, ok: false });
  }
};
