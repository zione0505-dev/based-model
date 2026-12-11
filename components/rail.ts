/**
 * PC 사이드바 레일 안 라벨: 접혀 있을 때는 투명(레일 밖으로 잘려 보이지 않음), 레일을 펼치면(hover·focus) 나타난다.
 * 투명도만 180ms ease-out. 동작 줄이기 설정(prefers-reduced-motion)이면 바로 바뀐다(motion-safe).
 * 레일(nav)에 group/rail 클래스가 있어야 한다 (components/AppShell).
 */
export const RAIL_LABEL =
  "whitespace-nowrap opacity-0 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100 motion-safe:transition-opacity motion-safe:duration-180 motion-safe:ease-out";
