import { ApplicationFrame } from '@/components/applications/application-frame';

export default async function ApplicationLayout({ params, children }) {
  const { applicationId } = await params;
  return <ApplicationFrame applicationId={applicationId}>{children}</ApplicationFrame>;
}
