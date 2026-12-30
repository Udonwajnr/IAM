import { GuidePage } from '@/components/developers/docs-page';

export const metadata = { title: 'Guide' };

export default async function Page({ params }) {
  const { guide } = await params;
  return <GuidePage slug={guide} />;
}
