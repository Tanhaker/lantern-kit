/**
 * JoinSpace: create a new space or join one by code (Req 12). Everything
 * happens on this device through SpaceManager; no network request is made.
 */
import { useId, useRef, useState, type FormEvent } from 'react';
import { SpaceManager, type SpaceInfo } from '@lantern-kit/core';

export interface JoinSpaceProps {
  /** Defaults to a `new SpaceManager()` created once per component instance. */
  spaceManager?: SpaceManager | undefined;
  /** Called with the joined space after `SpaceManager.join` succeeds. */
  onJoined?: ((space: SpaceInfo) => void) | undefined;
  /** Injectable for tests; defaults to `navigator.clipboard.writeText`. */
  clipboard?: ((text: string) => Promise<void>) | undefined;
}

type Mode = 'choose' | 'create' | 'join';
type CopyState = 'idle' | 'copied' | 'failed';

function defaultClipboard(text: string): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return Promise.reject(new Error('Clipboard is unavailable'));
  }
  return navigator.clipboard.writeText(text);
}

export function JoinSpace(props: JoinSpaceProps): JSX.Element {
  const { onJoined, clipboard } = props;
  const id = useId();
  const fallbackManager = useRef<SpaceManager | null>(null);
  const getManager = (): SpaceManager => {
    if (props.spaceManager !== undefined) return props.spaceManager;
    if (fallbackManager.current === null) fallbackManager.current = new SpaceManager();
    return fallbackManager.current;
  };

  const [mode, setMode] = useState<Mode>('choose');
  const [generated, setGenerated] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [errors, setErrors] = useState<{ code?: string | undefined; displayName?: string | undefined }>({});
  const [copy, setCopy] = useState<CopyState>('idle');

  const codeErrorId = `${id}-code-error`;
  const nameErrorId = `${id}-name-error`;

  const startCreate = (): void => {
    setGenerated(getManager().generateCode());
    setCopy('idle');
    setErrors({});
    setMode('create');
  };

  const startJoin = (): void => {
    setErrors({});
    setMode('join');
  };

  const copyCode = (): void => {
    const write = clipboard ?? defaultClipboard;
    let result: Promise<void>;
    try {
      result = Promise.resolve(write(generated));
    } catch {
      setCopy('failed');
      return;
    }
    result.then(
      () => setCopy('copied'),
      () => setCopy('failed'),
    );
  };

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const code = mode === 'create' ? generated : codeInput.trim().toUpperCase();
    const result = getManager().join(code, displayName);
    if ('kind' in result) {
      setErrors({ [result.field]: result.message });
      return;
    }
    setErrors({});
    onJoined?.(result);
  };

  if (mode === 'choose') {
    return (
      <div className="lk-join">
        <h2 className="lk-join__title">Choose a space</h2>
        <button type="button" className="lk-button lk-button--primary" onClick={startCreate}>
          Create a new space
        </button>
        <button type="button" className="lk-button" onClick={startJoin}>
          Join with a code
        </button>
      </div>
    );
  }

  return (
    <form className="lk-join" onSubmit={submit} noValidate>
      {mode === 'create' ? (
        <div className="lk-field">
          <label htmlFor={`${id}-new-code`} className="lk-field__label">
            Your new space code
          </label>
          <input
            id={`${id}-new-code`}
            className="lk-input lk-join__code"
            readOnly
            value={generated}
            aria-describedby={errors.code !== undefined ? codeErrorId : undefined}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className="lk-button" onClick={copyCode}>
            Copy code
          </button>
          {copy === 'copied' ? <p role="status">Copied</p> : null}
          {copy === 'failed' ? (
            <p role="alert" className="lk-field__error">
              Could not copy automatically. Select the code above and copy it manually.
            </p>
          ) : null}
          {errors.code !== undefined ? (
            <p id={codeErrorId} className="lk-field__error">
              {errors.code}
            </p>
          ) : null}
          <p className="lk-field__hint">Share this code with everyone who should see the same records.</p>
        </div>
      ) : (
        <div className="lk-field">
          <label htmlFor={`${id}-code`} className="lk-field__label">
            Space code
          </label>
          <input
            id={`${id}-code`}
            className="lk-input lk-join__code"
            value={codeInput}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={errors.code !== undefined ? true : undefined}
            aria-describedby={errors.code !== undefined ? codeErrorId : undefined}
            onChange={(e) => {
              setCodeInput(e.target.value);
              if (errors.code !== undefined) setErrors({ ...errors, code: undefined });
            }}
          />
          {errors.code !== undefined ? (
            <p id={codeErrorId} className="lk-field__error">
              {errors.code}
            </p>
          ) : null}
        </div>
      )}

      <div className="lk-field">
        <label htmlFor={`${id}-name`} className="lk-field__label">
          Display name
        </label>
        <input
          id={`${id}-name`}
          className="lk-input"
          value={displayName}
          autoComplete="off"
          aria-invalid={errors.displayName !== undefined ? true : undefined}
          aria-describedby={errors.displayName !== undefined ? nameErrorId : undefined}
          onChange={(e) => {
            setDisplayName(e.target.value);
            if (errors.displayName !== undefined) setErrors({ ...errors, displayName: undefined });
          }}
        />
        {errors.displayName !== undefined ? (
          <p id={nameErrorId} className="lk-field__error">
            {errors.displayName}
          </p>
        ) : null}
      </div>

      <button type="submit" className="lk-button lk-button--primary">
        {mode === 'create' ? 'Start this space' : 'Join space'}
      </button>
      <button type="button" className="lk-button" onClick={() => setMode('choose')}>
        Back
      </button>
    </form>
  );
}
