import { Toaster as Sonner, type ToasterProps } from 'sonner';

export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'flex w-full items-center gap-3 rounded-ui border border-line bg-glass-strong px-4 py-2.5 text-fg shadow-sheet',
          default: '',
          title: 'text-body font-semibold',
          description: 'text-caption font-medium text-fg-dim',
          success: '[&_[data-icon]]:text-good',
          error: 'border-danger/60 [&_[data-icon]]:text-danger',
          info: '',
          warning: '[&_[data-icon]]:text-accent',
          icon: '[&_svg]:size-5',
        },
      }}
      {...props}
    />
  );
}
