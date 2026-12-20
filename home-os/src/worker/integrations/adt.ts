/**
 * ADT+ has no public API for consumer systems. Home OS never shows an alarm state it cannot
 * read: this integration only links to the ADT+ app and explains why.
 */
import type { Integration } from './types';

export const adt: Integration = {
  id: 'adt',
  name: 'ADT+',
  summary: 'Arm, disarm and alarm status stay in the ADT+ app.',
  connection: 'link',
  notes: [
    'ADT does not offer a public API for home systems, so Home OS cannot read or change your alarm.',
    'Home OS never shows an alarm status it hasn’t read from ADT.',
  ],
  pollIntervalMs: Infinity,
  linkUrl: 'https://www.adt.com/',
  isAvailable: () => true,
  async listDevices() { return []; },
  async execute() { throw new Error('ADT+ cannot be controlled from Home OS.'); },
};
