import { Toaster as Sonner, type ToasterProps } from 'sonner';

export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'flex w-full items-center gap-3 rounded-game border-3 border-ink px-4 py-3 shadow-[0_4px_0_0_var(--color-ink)]',
          default: 'bg-paper text-ink',
          title: 'text-base leading-snug font-extrabold',
          description: 'text-sm font-bold text-ink/75',
          success: 'bg-grass text-white text-shadow-game',
          error: 'bg-danger text-white text-shadow-game',
          info: 'bg-primary text-white text-shadow-game',
          warning: 'bg-accent',
          icon: '[&_svg]:size-5',
        },
      }}
      {...props}
    />
  );
}
