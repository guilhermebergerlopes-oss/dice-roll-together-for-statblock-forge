import { calculateForgeRest, restCalculationHasBlockingSkips, type RestCalculationResult, type RestTemplateDefinition } from './engine.ts';
import { readRestButtons, type RestChoicePick } from './model.ts';
import type { RestFormulaRoller } from './formula.ts';
import type { RestNumericResolver } from './engine.ts';

export interface RestCharacterSnapshot {
  characterId: string;
  revision: string;
  /** Linked Forge Template identity and full execution fingerprint (API v3). */
  templateId?: string;
  templateFingerprint?: string;
  /** Rest-only fingerprint; independent from the Template's Dice Set configuration. */
  templateRestFingerprint?: string;
  template: RestTemplateDefinition;
  data: Record<string, unknown>;
}

export interface RestTransactionEvent {
  id: string;
  type: 'rest.completed';
  characterId: string;
  actorId: string;
  buttonId: string;
  buttonName: string;
  picks: RestChoicePick[];
  spends: Record<string, number>;
  counterChanges: RestCalculationResult['counterChanges'];
  resourceChanges: RestCalculationResult['resourceChanges'];
  formulaRolls: RestCalculationResult['formulaRolls'];
  skipped: RestCalculationResult['skipped'];
  createdAt: string;
}

export interface RestTransactionReceipt {
  idempotencyKey: string;
  characterId: string;
  revision: string;
  event: RestTransactionEvent;
  committedAt: string;
}

export interface RestCommitRequest {
  idempotencyKey: string;
  characterId: string;
  expectedRevision: string;
  nextData: Record<string, unknown>;
  event: RestTransactionEvent;
}

/**
 * Repository contract for a durable host implementation.
 * commitRest MUST compare the revision, persist nextData + event + idempotency receipt as one
 * logical commit, and return the existing receipt instead of applying a duplicate key.
 */
export interface RestStateRepository {
  readCharacter(characterId: string): Promise<RestCharacterSnapshot | null>;
  findRestReceipt(idempotencyKey: string): Promise<RestTransactionReceipt | null>;
  commitRest(request: RestCommitRequest): Promise<RestTransactionReceipt>;
}

export type RestTransactionErrorCode =
  | 'invalid-request'
  | 'not-authorized'
  | 'character-not-found'
  | 'rest-button-not-found'
  | 'invalid-rest-definition'
  | 'calculation-failed'
  | 'rule-not-supported'
  | 'state-conflict';

export class RestTransactionError extends Error {
  readonly code: RestTransactionErrorCode;

  constructor(code: RestTransactionErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'RestTransactionError';
  }
}

export interface ExecuteRestRequest {
  actorId: string;
  characterId: string;
  buttonId: string;
  idempotencyKey: string;
  picks?: readonly RestChoicePick[];
  /** Spend quantities keyed by rule reference: always:index or pick:pickIndex:index. */
  spends?: Readonly<Record<string, number>>;
}

export interface ExecuteRestResult {
  receipt: RestTransactionReceipt;
  calculation: Omit<RestCalculationResult, 'data'>;
  replayed: boolean;
}

export interface RestTransactionOptions {
  authorize?: (actorId: string, characterId: string) => boolean | Promise<boolean>;
  roll?: RestFormulaRoller;
  resolveNumericField?: RestNumericResolver;
  now?: () => Date;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function canonicalSpends(spends: Readonly<Record<string, number>> | undefined): Record<string, number> {
  return Object.fromEntries(Object.entries(spends ?? {}).sort(([left], [right]) => left.localeCompare(right)));
}

function validRequestText(value: string, maximum = 128): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

/** Serializes Rest requests per character while allowing different characters to rest concurrently. */
export class RestTransactionCoordinator {
  private readonly characterTails = new Map<string, Promise<void>>();
  private readonly repository: RestStateRepository;
  private readonly options: RestTransactionOptions;

  constructor(repository: RestStateRepository, options: RestTransactionOptions = {}) {
    this.repository = repository;
    this.options = options;
  }

  async execute(request: ExecuteRestRequest): Promise<ExecuteRestResult> {
    if (!validRequestText(request.actorId, 128)
      || !validRequestText(request.characterId, 256)
      || !validRequestText(request.buttonId, 128)
      || !validRequestText(request.idempotencyKey, 128)) {
      throw new RestTransactionError('invalid-request', 'The Rest request is missing a valid identifier.');
    }
    const suppliedSpends = request.spends ?? {};
    if (!suppliedSpends || typeof suppliedSpends !== 'object' || Array.isArray(suppliedSpends)
      || Object.entries(suppliedSpends).some(([key, value]) => !validRequestText(key, 96)
        || !Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1_000_000)) {
      throw new RestTransactionError('invalid-request', 'Spend selections must contain valid rule references and non-negative whole amounts.');
    }
    const spends = canonicalSpends(suppliedSpends);

    if (this.options.authorize && !await this.options.authorize(request.actorId, request.characterId)) {
      throw new RestTransactionError('not-authorized', 'The actor is not allowed to rest this character.');
    }

    const existing = await this.repository.findRestReceipt(request.idempotencyKey);
    if (existing) {
      if (!this.receiptMatchesRequest(existing, request)) {
        throw new RestTransactionError('invalid-request', 'This idempotency key was already used for a different Rest request.');
      }
      return { receipt: existing, calculation: this.calculationFromEvent(existing.event), replayed: true };
    }

    return this.withCharacterLock(request.characterId, async () => {
      const repeated = await this.repository.findRestReceipt(request.idempotencyKey);
      if (repeated) {
        if (!this.receiptMatchesRequest(repeated, request)) {
          throw new RestTransactionError('invalid-request', 'This idempotency key was already used for a different Rest request.');
        }
        return { receipt: repeated, calculation: this.calculationFromEvent(repeated.event), replayed: true };
      }

      if (this.options.authorize && !await this.options.authorize(request.actorId, request.characterId)) {
        throw new RestTransactionError('not-authorized', 'The actor is not allowed to rest this character.');
      }

      const snapshot = await this.repository.readCharacter(request.characterId);
      if (!snapshot) throw new RestTransactionError('character-not-found', 'The selected character does not exist on the host.');

      const parsed = readRestButtons(snapshot.template.recovery);
      if (parsed.issues.length > 0) {
        throw new RestTransactionError('invalid-rest-definition', 'The character Template contains invalid Rest definitions.');
      }
      const button = parsed.buttons.find((candidate) => candidate.id === request.buttonId);
      if (!button) throw new RestTransactionError('rest-button-not-found', 'The selected Rest button no longer exists.');

      let calculation: RestCalculationResult;
      try {
        calculation = calculateForgeRest({
          template: snapshot.template,
          data: snapshot.data,
          button,
          picks: request.picks ?? [],
          spends,
          roll: this.options.roll,
          resolveNumericField: this.options.resolveNumericField,
        });
      } catch (error) {
        throw new RestTransactionError(
          'calculation-failed',
          error instanceof Error ? error.message : 'The Rest calculation failed.',
        );
      }

      if (restCalculationHasBlockingSkips(calculation)) {
        const reasons = [...new Set(calculation.skipped
          .filter((skip) => skip.reason !== 'for-other-character')
          .map((skip) => `${skip.field || skip.ref}: ${skip.reason}${skip.reference ? ` (${skip.reference})` : ''}`))];
        const unsupported = calculation.skipped.some((skip) => skip.reason === 'unsupported-operation');
        throw new RestTransactionError(
          unsupported ? 'rule-not-supported' : 'calculation-failed',
          `No changes were committed. ${reasons.join('; ')}`,
        );
      }

      const now = (this.options.now ?? (() => new Date()))();
      const createdAt = now.toISOString();
      const event: RestTransactionEvent = {
        id: request.idempotencyKey,
        type: 'rest.completed',
        characterId: request.characterId,
        actorId: request.actorId,
        buttonId: button.id,
        buttonName: button.name,
        picks: clone([...(request.picks ?? [])]),
        spends: clone({ ...spends }),
        counterChanges: clone(calculation.counterChanges),
        resourceChanges: clone(calculation.resourceChanges),
        formulaRolls: clone(calculation.formulaRolls),
        skipped: clone(calculation.skipped),
        createdAt,
      };

      let receipt: RestTransactionReceipt;
      try {
        receipt = await this.repository.commitRest({
          idempotencyKey: request.idempotencyKey,
          characterId: request.characterId,
          expectedRevision: snapshot.revision,
          nextData: calculation.data,
          event,
        });
      } catch (error) {
        if (error instanceof RestStateConflictError) {
          throw new RestTransactionError('state-conflict', 'The character changed during Rest. Reopen the Rest chooser and try again.');
        }
        throw error;
      }

      return {
        receipt,
        calculation: {
          counterChanges: calculation.counterChanges,
          resourceChanges: calculation.resourceChanges,
          formulaRolls: calculation.formulaRolls,
          skipped: calculation.skipped,
        },
        replayed: false,
      };
    });
  }

  private receiptMatchesRequest(receipt: RestTransactionReceipt, request: ExecuteRestRequest): boolean {
    const picks = [...(request.picks ?? [])];
    return receipt.characterId === request.characterId
      && receipt.event.actorId === request.actorId
      && receipt.event.buttonId === request.buttonId
      && JSON.stringify(receipt.event.picks) === JSON.stringify(picks)
      && JSON.stringify(canonicalSpends(receipt.event.spends)) === JSON.stringify(canonicalSpends(request.spends));
  }

  private calculationFromEvent(event: RestTransactionEvent): Omit<RestCalculationResult, 'data'> {
    return {
      counterChanges: clone(event.counterChanges),
      resourceChanges: clone(event.resourceChanges),
      formulaRolls: clone(event.formulaRolls),
      skipped: clone(event.skipped),
    };
  }

  private async withCharacterLock<T>(characterId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.characterTails.get(characterId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => gate);
    this.characterTails.set(characterId, tail);
    await previous;
    try {
      return await action();
    } finally {
      release();
      if (this.characterTails.get(characterId) === tail) this.characterTails.delete(characterId);
    }
  }
}

export class RestStateConflictError extends Error {
  constructor() {
    super('Rest character revision conflict.');
    this.name = 'RestStateConflictError';
  }
}

/** In-memory repository for tests and local previews; production storage must persist receipts atomically. */
export class InMemoryRestStateRepository implements RestStateRepository {
  private readonly characters = new Map<string, RestCharacterSnapshot>();
  private readonly receipts = new Map<string, RestTransactionReceipt>();
  private revisionCounter = 0;

  seed(snapshot: RestCharacterSnapshot): void {
    this.characters.set(snapshot.characterId, clone(snapshot));
  }

  async readCharacter(characterId: string): Promise<RestCharacterSnapshot | null> {
    const snapshot = this.characters.get(characterId);
    return snapshot ? clone(snapshot) : null;
  }

  async findRestReceipt(idempotencyKey: string): Promise<RestTransactionReceipt | null> {
    const receipt = this.receipts.get(idempotencyKey);
    return receipt ? clone(receipt) : null;
  }

  async commitRest(request: RestCommitRequest): Promise<RestTransactionReceipt> {
    const existing = this.receipts.get(request.idempotencyKey);
    if (existing) {
      const sameIntent = existing.characterId === request.characterId
        && existing.event.actorId === request.event.actorId
        && existing.event.buttonId === request.event.buttonId
        && JSON.stringify(existing.event.picks) === JSON.stringify(request.event.picks)
        && JSON.stringify(canonicalSpends(existing.event.spends)) === JSON.stringify(canonicalSpends(request.event.spends));
      if (!sameIntent) throw new Error('Idempotency key belongs to another Rest request.');
      return clone(existing);
    }
    const current = this.characters.get(request.characterId);
    if (!current) throw new Error('Character not found during Rest commit.');
    if (current.revision !== request.expectedRevision) throw new RestStateConflictError();
    const revision = `rest-${++this.revisionCounter}`;
    const receipt: RestTransactionReceipt = {
      idempotencyKey: request.idempotencyKey,
      characterId: request.characterId,
      revision,
      event: clone(request.event),
      committedAt: new Date().toISOString(),
    };
    this.characters.set(request.characterId, {
      ...current,
      revision,
      data: clone(request.nextData),
    });
    this.receipts.set(request.idempotencyKey, receipt);
    return clone(receipt);
  }
}
