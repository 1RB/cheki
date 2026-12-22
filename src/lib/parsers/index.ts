/**
 * Parser index - auto-registers all bank parsers.
 *
 * Import this module to make all parsers available.
 * To add a new bank parser: create a file, extend BaseParser,
 * register it here, and add the bank to banks.json.
 */
import { registerParser } from "./registry";
import { CBEParser, CBENewParser } from "./cbe";
import { TelebirrParser } from "./telebirr";
import { BOAParser } from "./boa";
import { MpesaParser } from "./mpesa";
import { DashenParser } from "./dashen";
import { EBirrParser } from "./ebirr";
import { ZemenParser } from "./zemen";
import { CBEBirrParser } from "./cbebirr";
import { SiinqeeParser, SiinqeeEbirrParser } from "./siinqee";
import { AwashParser } from "./awash";
import { ZamZamParser } from "./zamzam";
import { BunnaParser } from "./bunna";
import { WegagenParser } from "./wegagen";
import { HijraParser } from "./hijra";
import { RammisParser } from "./rammis";
import { AbayParser } from "./abay";
import { KaafiParser } from "./kaafi";
import { AmharaParser } from "./amhara";
import { BerhanParser } from "./berhan";

// Register all parsers
registerParser(new CBEParser());
registerParser(new CBENewParser());
registerParser(new TelebirrParser());
registerParser(new BOAParser());
registerParser(new MpesaParser());
registerParser(new DashenParser());
registerParser(new EBirrParser());
registerParser(new ZemenParser());
registerParser(new CBEBirrParser());
registerParser(new SiinqeeParser());
registerParser(new SiinqeeEbirrParser());
registerParser(new AwashParser());
registerParser(new ZamZamParser());
registerParser(new BunnaParser());
registerParser(new WegagenParser());
registerParser(new HijraParser());
registerParser(new RammisParser());
registerParser(new AbayParser());
registerParser(new KaafiParser());
registerParser(new AmharaParser());
registerParser(new BerhanParser());

// Re-export for convenience
export { CBEParser, CBENewParser } from "./cbe";
export { TelebirrParser } from "./telebirr";
export { BOAParser } from "./boa";
export { MpesaParser } from "./mpesa";
export { DashenParser } from "./dashen";
export { EBirrParser } from "./ebirr";
export { ZemenParser } from "./zemen";
export { CBEBirrParser } from "./cbebirr";
export { SiinqeeParser, SiinqeeEbirrParser } from "./siinqee";
export { AwashParser } from "./awash";
export { ZamZamParser } from "./zamzam";
export { BunnaParser } from "./bunna";
export { WegagenParser } from "./wegagen";
export { HijraParser } from "./hijra";
export { RammisParser } from "./rammis";
export { AbayParser } from "./abay";
export { KaafiParser } from "./kaafi";
export { AmharaParser } from "./amhara";
export { BerhanParser } from "./berhan";
export { BaseParser } from "./base";
export {
  registerParser,
  getParser,
  getRegisteredBankIds,
  isBankSupported,
} from "./registry";
export type { RegisteredParser } from "./registry";
