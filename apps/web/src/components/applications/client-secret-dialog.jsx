import { SecretDialog } from '@/components/ui/secret-dialog';

export function ClientSecretDialog({ secret, application, onClose }) {
  return (
    <SecretDialog
      title={`Client secret of ${application.name}`}
      description="Store it on your server, never in code that reaches a browser or a device. It cannot be shown again."
      label="Client secret"
      values={[secret]}
      savedLabel="I have saved the secret"
      onClose={onClose}
    />
  );
}
