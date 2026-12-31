import { useEffect, useState } from 'react';
import { create, reload, update } from './api.js';
import { RESOURCES } from './resources.js';
import { navigate, paths, setDirty } from './router.js';

/** Saving behaviour shared by both editors. */
export function useSave({ type, id, dirty, onDone }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);

  useEffect(() => { setDirty(dirty); }, [dirty]);
  useEffect(() => () => setDirty(false), []);

  async function save(body, title, asNew = false) {
    const updating = id && !asNew;
    setBusy(true);
    setFailure(null);
    try {
      const saved = updating ? await update(type, id, body) : await create(type, body);
      await reload(type);
      onDone(updating ? `Saved ${title}` : `Created ${title}`);
      navigate(paths.item(type, saved?.id || id));
    } catch (error) {
      setFailure({ error, title: `The ${RESOURCES[type].one} was not ${updating ? 'saved' : 'created'}` });
      setBusy(false);
    }
  }

  return { busy, failure, save, saveAsNew: (body, title) => save(body, title, true) };
}

/** Moves focus to the first field with a message, once it has rendered. */
export function focusFirstError(form) {
  requestAnimationFrame(() => {
    const target = form.querySelector('[aria-invalid="true"], .error');
    target?.scrollIntoView({ block: 'center' });
    (target?.matches('.error') ? target.closest('fieldset')?.querySelector('input, select, textarea, button') : target)?.focus({ preventScroll: true });
  });
}
