import { MessageMarkdown } from './MessageMarkdown';
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { SessionContext } from './api';
import { Badge, Boundary } from './ui';
import { workspaceForm, memoryForm } from './types';
afterEach(cleanup);
const session = {
  token: 'fixture',
  project: 'demo',
  language: 'en' as const,
  setProject: vi.fn(),
  setToken: vi.fn(),
  setLanguage: vi.fn(),
};
describe('frontend contracts', () => {
  it('rejects invalid identifiers and empty memory', () => {
    expect(workspaceForm.safeParse({ id: '../bad', name: 'Demo', description: '' }).success).toBe(
      false,
    );
    expect(memoryForm.safeParse({ title: '', text: 'record' }).success).toBe(false);
  });
  it('renders execution status and loading state accessibly', () => {
    render(
      <SessionContext.Provider value={session}>
        <Badge state="done" />
        <Boundary loading error={null}>
          Hidden
        </Boundary>
      </SessionContext.Provider>,
    );
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText('Hidden')).toBeNull();
  });
  it('exposes the actual error', () => {
    render(
      <SessionContext.Provider value={session}>
        <Boundary loading={false} error={new Error('Denied')}>
          Hidden
        </Boundary>
      </SessionContext.Provider>,
    );
    expect(screen.getByRole('alert').textContent).toBe('Denied');
  });
});

it('renders restricted Markdown without interpreting raw HTML', () => {
  const { container } = render(
    <MessageMarkdown text={'**Verified** <img src=x onerror=alert(1)> \n```\n<iframe>\n```'} />,
  );
  expect(container.querySelector('strong')?.textContent).toBe('Verified');
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('iframe')).toBeNull();
  expect(container.querySelector('code')?.textContent).toBe('<iframe>');
});
