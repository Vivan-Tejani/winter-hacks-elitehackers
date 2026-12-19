const symbols = {
  grain:
    'M8 3h8l-2 4c4 2 6 7 6 10s-2 4-4 4H8c-2 0-4-1-4-4s2-8 6-10L8 3zm1 4h6M12 18v-6m0 3-3-2m3 2 3-2',
  ticket: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zm12 1v2m0 3v2m0 3v2M6 12l2 2 4-4',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 5 3 3 5-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  person: 'M15 21v-2a6 6 0 0 0-12 0v2M9 3a4 4 0 1 1-.01 8A4 4 0 0 1 9 3Zm7 10 2 2 4-4',
  clock: 'M12 3a9 9 0 1 1-.01 18A9 9 0 0 1 12 3ZM12 7v5l3 2',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  check: 'M4 12l5 5L20 6',
  sound: 'M3 9h4l5-5v16l-5-5H3zm13-1q4 4 0 8m3-11q6 7 0 14',
  COORDINATOR: 'M3 21V9l9-6 9 6v12H3zm6 0v-7h6v7M12 8v2M1 10l11-8 11 8',
  APPROVER: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 11l3 3 5-5',
  OPERATOR: 'M3 10v11h18V10M1 10l3-7h16l3 7q-3 4-6 0-2 4-5 0-3 4-5 0-3 4-6 0M9 21v-6h6v6',
};
export function Icon({ name }: { name: keyof typeof symbols }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={symbols[name]} />
    </svg>
  );
}
