import { Button } from '@/components/ui/button';

/** Instead of the dashboard, while there is nothing to show in it. */
export function FullPageMessage({ title, isLoading = false, action, children }) {
  return (
    <main className="flex min-h-dvh flex-col px-6 pt-8 sm:px-12 sm:pt-10">
      <p className="text-xl font-bold [font-stretch:118%]">IdentityHub</p>
      <div className="mt-20 max-w-md" role={isLoading ? 'status' : 'alert'}>
        <h1 className={isLoading ? 'text-ink-soft' : 'text-2xl font-semibold [font-stretch:112%]'}>
          {title}
        </h1>
        {children && <p className="text-ink-soft mt-2 leading-relaxed">{children}</p>}
        {action && (
          <div className="mt-6">
            <Button variant="primary" onClick={action.onClick}>
              {action.label}
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
