/** Public deployment identity and the server-owned subscription ceiling. */
export interface WorkspaceRuntime {
  readonly deploymentMode: "standalone" | "saas";
  readonly tenant: { readonly id: string; readonly slug: string; readonly origin: string } | null;
  readonly branding: { readonly productName: string; readonly companyName: string; readonly logoUrl: string | null };
  readonly serverNow: string;
  readonly subscriptionExpiresAt: string | null;
  readonly readOnly: boolean;
  readonly onlineLicenseRequired?: boolean;
  readonly entitledModules: readonly string[];
  readonly revision: number;
}
