interface StatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
}

export function getStatusMeta(status: string): StatusMeta {
  switch (status) {
    case "APPROVED":
      return {
        label: "APPROVED",
        badgeClass: "bg-[#B5EAC9]/45 text-[#145834] border border-[#B5EAC9]",
        dotClass: "bg-[#229A5B]",
      };
    case "READY_TO_APPROVE":
      return {
        label: "READY_TO_APPROVE",
        badgeClass: "bg-[#E3E5FC] text-[#282B6E] border border-[#CFD2F9]",
        dotClass: "bg-[#5B62D6]",
      };
    case "NEEDS_REVIEW":
      return {
        label: "NEEDS_REVIEW",
        badgeClass: "bg-[#FEF6E6] text-[#94620B] border border-[#E8AD45]/40",
        dotClass: "bg-[#E8AD45]",
      };
    case "FAILED":
    case "REJECTED":
      return {
        label: status,
        badgeClass: "bg-[#FDECEC] text-[#A62828] border border-[#DF5353]/35",
        dotClass: "bg-[#DF5353]",
      };
    case "EXTRACTING":
    case "QUEUED":
    default:
      return {
        label: status,
        badgeClass: "bg-[#F7F7FB] text-[#555566] border border-[#EBEBF2]",
        dotClass: "bg-[#7C7C8A]",
      };
  }
}

export function statusBadgeClass(status: string): string {
  return getStatusMeta(status).badgeClass;
}

interface StatusBadgeProps {
  status: string;
  showDot?: boolean;
  className?: string;
}

export function StatusBadge({ status, showDot = true, className = "" }: StatusBadgeProps) {
  const meta = getStatusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold tracking-wide ${meta.badgeClass} ${className}`}
    >
      {showDot && <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />}
      <span>{meta.label}</span>
    </span>
  );
}
