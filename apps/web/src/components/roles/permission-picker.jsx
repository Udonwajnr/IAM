'use client';

import { CheckboxField } from '@/components/ui/field';
import { toWords } from '@/lib/format';

/**
 * Permissions by what they are about, with what each allows first and its key second.
 *
 * @param selected A set of IDs.
 * @param canGrant Whether the person may give this permission to others. The
 *   API refuses to pass on what someone does not have themselves.
 */
export function PermissionPicker({
  permissions,
  selected,
  onChange,
  canGrant = () => true,
  isReadOnly = false,
}) {
  const groups = Map.groupBy(permissions, ({ resource }) => resource);
  function toggle(id) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  }
  return (
    <div className="space-y-6">
      {[...groups].map(([resource, items]) => (
        <fieldset key={resource}>
          <legend className="mb-2.5 text-sm font-semibold">{toWords(resource)}</legend>
          <div className="space-y-2.5">
            {items.map(({ id, key, name, description }) => (
              <CheckboxField
                key={id}
                label={name}
                hint={
                  <>
                    {description && <>{description} </>}
                    <code className="font-mono text-[0.8125rem]">{key}</code>
                  </>
                }
                checked={selected.has(id)}
                disabled={isReadOnly || (!selected.has(id) && !canGrant(key))}
                onChange={() => toggle(id)}
              />
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
