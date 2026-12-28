import { Camera } from 'lucide-react';
import { hudBlockRef } from '@/store/hud';
import { takePhoto } from '@/store/room';
import { IconButton } from '@/ui/components/IconButton';

/** 시점 버튼 줄의 오른쪽 끝. 3D 화면만 사진으로 남긴다 */
export function CaptureButton() {
  return (
    <IconButton
      label="사진 찍기"
      ref={hudBlockRef}
      data-ui
      onClick={takePhoto}
      className="pointer-events-auto absolute top-[calc(var(--edge)+var(--view-top))] right-(--view-right) bg-glass-strong"
    >
      <Camera aria-hidden />
    </IconButton>
  );
}
