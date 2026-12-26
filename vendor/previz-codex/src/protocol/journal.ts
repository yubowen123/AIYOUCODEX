/**
 * The journal: every batch of operations a project has received, in order of arrival.
 * It travels with the project next to the GLB. `checkpoint` says how far the saved GLB
 * already includes them, so a batch added while nobody had the project open (status
 * "pending") is applied the next time it is opened, and no batch is ever applied twice.
 */
import type { Operation } from './ops.ts';

export interface JournalEntry {
  /** Order of arrival, counting from 1. */
  sequence: number;
  /** Names the batch. A batch whose id is already in the journal is not applied again. */
  id: string;
  origin: 'agent' | 'tool';
  /** The agent run that produced the batch. */
  task?: string;
  /** ISO 8601. */
  at?: string;
  status: 'pending' | 'applied' | 'rejected';
  /** Why a rejected batch did not apply. */
  problem?: string;
  operations: Operation[];
}

export interface Journal {
  version: 1;
  /** Batches up to this number are already inside the saved GLB. */
  checkpoint: number;
  entries: JournalEntry[];
}

/** Older entries beyond this many are dropped; the checkpoint keeps counting. */
const KEPT = 500;

export const emptyJournal = (): Journal => ({ version: 1, checkpoint: 0, entries: [] });

const lastSequence = (journal: Journal) => journal.entries.reduce((max, entry) => Math.max(max, entry.sequence), journal.checkpoint);

export const hasBatch = (journal: Journal, id: string): boolean => journal.entries.some((entry) => entry.id === id);

/** A copy of the journal with one more entry, numbered after the last. */
export function recordBatch(journal: Journal, entry: Omit<JournalEntry, 'sequence'>): Journal {
  const sequence = lastSequence(journal) + 1;
  return { ...journal, entries: [...journal.entries, { sequence, ...entry }].slice(-KEPT) };
}

/** Batches that arrived after the saved GLB was written and are still waiting, oldest first. */
export function waitingBatches(journal: Journal): JournalEntry[] {
  return journal.entries.filter((entry) => entry.status === 'pending' && entry.sequence > journal.checkpoint).sort((a, b) => a.sequence - b.sequence);
}

/** A copy with one entry's outcome filled in. */
export function settleBatch(journal: Journal, sequence: number, problem: string | null): Journal {
  return {
    ...journal,
    entries: journal.entries.map((entry) => {
      if (entry.sequence !== sequence) return entry;
      const { problem: _old, ...rest } = entry;
      return problem === null ? { ...rest, status: 'applied' as const } : { ...rest, status: 'rejected' as const, problem };
    }),
  };
}

/** A copy whose checkpoint covers everything that is no longer waiting: call it when the scene is saved. */
export function sealJournal(journal: Journal): Journal {
  const waiting = waitingBatches(journal);
  const checkpoint = waiting.length > 0 ? waiting[0].sequence - 1 : lastSequence(journal);
  return { ...journal, checkpoint: Math.max(journal.checkpoint, checkpoint) };
}
