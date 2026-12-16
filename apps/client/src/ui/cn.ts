import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// theme.css의 이름을 알려 주지 않으면 `text-body`를 글자색으로 보고 `text-fg`와 겹친다며 지운다
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['caption', 'body', 'title', 'display', 'input'],
      radius: ['ui', 'panel', 'game', 'game-lg'],
      shadow: ['sheet', 'block'],
      'text-shadow': ['scene', 'game'],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
