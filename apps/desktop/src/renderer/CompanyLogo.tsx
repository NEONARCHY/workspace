import whiteLogo from "./assets/yuksalish-logo-white.png";
import colorLogo from "./assets/yuksalish-logo-color.png";
import { useDocumentColorTheme } from "./color-theme";
import { useState } from "react";
import { useWorkspaceRuntime } from "./workspace-runtime-provider";
import { isSaasBuild } from "./workspace-runtime";

/** Original company artwork, bundled locally and never recoloured or cropped. */
export function CompanyLogo({ tone, className = "" }: {
  readonly tone: "white" | "color";
  readonly className?: string;
}) {
  const theme = useDocumentColorTheme();
  const { runtime } = useWorkspaceRuntime();
  const [failedLogo, setFailedLogo] = useState<string>();
  if (isSaasBuild() && runtime) {
    const { companyName, logoUrl } = runtime.branding;
    const source = logoUrl && runtime.tenant ? new URL(logoUrl, runtime.tenant.origin).href : undefined;
    if (!source || failedLogo === source) return <span className={`company-logo company-logo-name ${className}`} role="img" aria-label={companyName}>{companyName}</span>;
    return <img className={`company-logo ${className}`} src={source} alt={companyName} draggable={false} onError={() => setFailedLogo(source)} />;
  }
  return <img className={`company-logo ${className}`} src={tone === "white" || theme === "dark" ? whiteLogo : colorLogo}
    width={3058} height={1010} alt="Yuksalish" draggable={false} />;
}
