import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ErrorInline, Screen, Skeleton } from '../ui/components.js';
import { Markdown } from '../ui/Markdown.js';

const TITLES: Record<string, string> = { privacy: 'Privacy policy', terms: 'Terms of service', children: 'Children’s privacy', cookies: 'Cookies and storage', credits: 'Credits and licences' };

/** Legal documents, in the player's language (English when there is no translation). */
export default function Legal({ params }: { params: Record<string, string> }) {
  const { t, i18n } = useTranslation();
  const doc = params.doc ?? 'privacy';
  const q = useQuery({
    queryKey: ['legal', doc, i18n.language],
    queryFn: async () => {
      const r = await fetch(`/v1/legal/${doc}?lang=${i18n.language}`);
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    },
    staleTime: 3_600_000,
  });
  return (
    <Screen title={t(`legal.${doc}`, TITLES[doc] ?? doc)}>
      {q.isLoading && <Skeleton n={8} />}
      {q.isError && <ErrorInline message={t('errors.load', 'Could not load. Check your connection.')} onRetry={() => void q.refetch()} />}
      {q.data && <Markdown src={q.data} />}
    </Screen>
  );
}
