import { CircleAlert } from 'lucide-react';

/** What is wrong with one field, from the answer of the API. */
export const problemOf = (problem, path) =>
  problem?.details.find((detail) => detail.path === path || detail.path.startsWith(`${path}.`))
    ?.message;

/**
 * Why a change did not work. Always present, so that screen readers announce it.
 *
 * @param fields Those that show their own problem.
 */
export function Problem({ problem, fields = [] }) {
  const others =
    problem?.details.filter(({ path }) => !fields.some((field) => path.startsWith(field))) ?? [];
  return (
    <div role="alert" className="empty:m-0!">
      {problem && (
        <div className="bg-rose-wash flex gap-2.5 rounded-md px-3 py-2.5 text-sm">
          <CircleAlert aria-hidden="true" className="text-engrave-rose mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p>{problem.message}</p>
            {others.length > 0 && (
              <ul className="mt-1 list-disc pl-4">
                {others.map(({ path, message }) => (
                  <li key={path + message}>{path ? `${path}: ${message}` : message}</li>
                ))}
              </ul>
            )}
            {problem.requestId && problem.details.length === 0 && (
              <p className="text-ink-soft mt-1 text-[0.8125rem]">Request ID: {problem.requestId}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
