import internalLogo from "./assets/yuksalish-logo.png";
import { useState } from "react";
import { useWorkspaceRuntime } from "./workspace-runtime-provider";
import { isSaasBuild } from "./workspace-runtime";

/** The original Yuksalish PNG supplies the proportions and transparency. */
export function CompanyLogo({ tone, className = "" }: {
  readonly tone: "white" | "color" | "auto";
  readonly className?: string;
}) {
  const { runtime } = useWorkspaceRuntime();
  const [failedLogo, setFailedLogo] = useState<string>();
  if (isSaasBuild()) {
    const companyName = runtime?.branding.companyName ?? "Workspace";
    const logoUrl = runtime?.branding.logoUrl;
    const source = logoUrl && runtime?.tenant ? new URL(logoUrl, runtime.tenant.origin).href : undefined;
    if (!source || failedLogo === source) return <span className={`company-logo company-logo-name ${className}`} role="img" aria-label={companyName}>{companyName}</span>;
    return <img className={`company-logo ${className}`} src={source} alt={companyName} draggable={false} onError={() => setFailedLogo(source)} />;
  }
  return <img className={`company-logo company-logo--internal ${className}`} src={internalLogo}
    data-logo-tone={tone}
    width={1907} height={825} alt="Yuksalish" draggable={false} />;
}
