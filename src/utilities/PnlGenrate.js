import CustomInfoProvider from '../Dashboard/exchange/crypto-exchange-front-end-main/src/components/CustomInfoProvider';
import RNFS from 'react-native-fs';
import { Alert, Platform } from 'react-native';
import { buildPnlWorkbook } from './pnlXlsx';

// File-name safe form of the period label ("Last 1 Week" -> "Last_1_Week").
const fileSlug = (s) => String(s || 'report').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'report';

/**
 * Builds the Stellar P&L workbook (see pnlXlsx.js) and saves it:
 * Android → Downloads, iOS → app Documents (Files app → SwiftEx Wallet).
 * @param {object} d        /pnl engine response (`res.data`)
 * @param {string} period   label shown in the report, e.g. "Last 1 Week"
 * @param {string} address  Stellar wallet address
 */
export async function buildXlsxZip(d, period, address) {
  try {
    const zipdata = buildPnlWorkbook(d, { address, period, generatedAt: new Date() });
    const fileName = `swiftex_stellar_pnl_${fileSlug(period)}_${Date.now()}.xlsx`;
    const iosFilePath = `${RNFS.DocumentDirectoryPath}/${fileName}`;
    const path = `/storage/emulated/0/Download/${fileName}`;
    const base64Data = Buffer.from(zipdata).toString('base64');
    await RNFS.writeFile(Platform.OS === "android" ? path : iosFilePath, base64Data, 'base64');
    if (Platform.OS === "ios") {
      Alert.alert("Export Successful", "Your report has been generated successfully and saved in the SwiftEx Wallet folder under On My iPhone.");
    } else {
      CustomInfoProvider.hide();
      CustomInfoProvider.show("success", "Export Successful", "Your report has been generated and saved in downloads successfully.");
    }
  } catch (error) {
    console.info("error in xlsc", error)
    if (Platform.OS === "ios") {
      Alert.alert("Export Failed", "Unable to generate or save the report. Please try again.");
    } else {
      CustomInfoProvider.show("error", "Export Failed", "Unable to generate or save the report. Please try again.");
    }
  }
}
