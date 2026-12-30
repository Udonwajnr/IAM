import { TextAreaField } from '@/components/ui/field';

const EXAMPLES = {
  NATIVE:
    'https, a loopback address such as http://127.0.0.1/callback, or a scheme such as com.example.app:/callback.',
  OTHER: 'https, or http for localhost while you develop.',
};

/** Read it with `toLines`. */
export function RedirectUrisField({ applicationType, problem, ...props }) {
  // The API names the line, as in `redirectUris.1`.
  const wrong = problem?.details.filter(({ path }) => path.startsWith('redirectUris')) ?? [];
  const error = wrong
    .map(({ path, message }) => {
      const line = Number(path.split('.')[1]);
      return Number.isInteger(line) ? `Line ${line + 1}: ${message}` : message;
    })
    .join('. ');
  return (
    <TextAreaField
      isCode
      label="Redirect URIs"
      name="redirectUris"
      rows={3}
      placeholder="https://app.example.com/callback"
      hint={`Where people may be sent back to after signing in, one on each line. Compared exactly. Use ${EXAMPLES[applicationType] ?? EXAMPLES.OTHER}`}
      error={error || undefined}
      {...props}
    />
  );
}
