const c = (n) => `rgb(var(--${n}) / <alpha-value>)`;
tailwind.config = {
  theme: {
    extend: {
      fontFamily: { sans: ['"Schibsted Grotesk"', 'system-ui', 'sans-serif'] },
      colors: { mist: c('mist'), ink: c('ink'), slate: c('slate'), muted: c('muted'), cobalt: c('cobalt'), signal: c('signal'), line: c('line'), panel: c('panel') },
    },
  },
};

