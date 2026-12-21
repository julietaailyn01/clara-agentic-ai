import React from 'react';
import { markdown } from '../../../apps/panel/markdown.js';
export function MessageMarkdown({ text }: { text: string }) {
  // The existing backend-tested renderer escapes all input before adding a restricted HTML subset.
  return <div className="message-markdown" dangerouslySetInnerHTML={{ __html: markdown(text) }} />;
}
