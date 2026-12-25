/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SERVER_URL?: string;
  readonly VITE_MUTE?: string;
  readonly VITE_XMAS_ENDS_AT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
