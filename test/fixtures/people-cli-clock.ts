const SystemDate = globalThis.Date;
const offset = Number(process.env.CREW_TEST_CLI_CLOCK_OFFSET_MS);

globalThis.Date = class extends SystemDate {
  constructor(value?: string | number) {
    super(value ?? SystemDate.now() + offset);
  }

  static now() {
    return SystemDate.now() + offset;
  }
} as DateConstructor;
