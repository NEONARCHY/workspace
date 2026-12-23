interface Window {
  yuksalish?: {
    readonly openExternalLink?: (url: string) => Promise<boolean>;
    readonly openMailAuthorization?: (url: string) => Promise<boolean>;
    readonly openZoomMeeting?: (url: string) => Promise<boolean>;
    readonly platform: string;
    readonly version: string;
    readonly reportDiagnostic?: (payload: { category: string; name: string; frames: string }) => Promise<void>;
    readonly showNotification?: (payload: {
      readonly id: string;
      readonly title: string;
      readonly body: string;
      readonly section: string;
      readonly entityId?: string;
    }) => Promise<boolean>;
    readonly onNotificationOpen?: (listener: (payload: {
      readonly id: string;
      readonly section: string;
      readonly entityId?: string;
    }) => void) => () => void;
    readonly configureUpdates?: (apiBaseUrl: string, accessToken: string) => Promise<{
      readonly phase: "idle" | "checking" | "available" | "downloading" | "ready" | "current" | "error";
      readonly version?: string;
      readonly percent?: number;
      readonly message?: string;
    }>;
    readonly checkForUpdates?: () => Promise<{
      readonly phase: "idle" | "checking" | "available" | "downloading" | "ready" | "current" | "error";
      readonly version?: string;
      readonly percent?: number;
      readonly message?: string;
    }>;
    readonly installUpdate?: () => Promise<void>;
    readonly onUpdateStatus?: (listener: (status: {
      readonly phase: "idle" | "checking" | "available" | "downloading" | "ready" | "current" | "error";
      readonly version?: string;
      readonly percent?: number;
      readonly message?: string;
    }) => void) => () => void;
    readonly loadDraft?: (key: string) => Promise<string | null>;
    readonly saveDraft?: (key: string, text: string) => Promise<boolean>;
    readonly clearDraft?: (key: string) => Promise<void>;
    readonly loadSession?: () => Promise<string | null>;
    readonly saveSession?: (refreshToken: string) => Promise<boolean>;
    readonly clearSession?: () => Promise<void>;
  };
}

declare const __YUKSALISH_BUILD_ID__: string;
declare const __YUKSALISH_APP_VERSION__: string;
declare const __YUKSALISH_RELEASE_NOTES__: { readonly title: string; readonly items: readonly string[] };
declare const __YUKSALISH_UPDATE_ENTRIES__: readonly {
  readonly id: string;
  readonly date: string;
  readonly version: string;
  readonly items: readonly string[];
}[];
declare const __YUKSALISH_RELEASE_HISTORY__: readonly {
  readonly version: string;
  readonly date: string;
  readonly title: string;
  readonly items: readonly string[];
}[];
