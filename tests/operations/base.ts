const port = Number(process.env.CHATBOB_TEST_OPS_PORT ?? 18445);
if (![18445, 18447, 18448, 18449].includes(port))
  throw new Error("Choose an operations test port");
export const address = "http://127.0.0.1:" + port + "/labor/arbeitsraum/";
