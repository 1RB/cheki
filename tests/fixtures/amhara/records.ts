/**
 * Synthetic Amhara Bank records, shaped like the two real answers seen on
 * 2026-12-04 (one outgoing and one incoming IPS transfer). Every name,
 * account, reference and address here is made up.
 */
export const SYNTH_AMHARA_REF_OUT = "FT26001SAMPL";
export const SYNTH_AMHARA_REF_IN = "FT26002TESTX";
export const SYNTH_AMHARA_API_OUT = `https://transaction.amharabank.com.et/${SYNTH_AMHARA_REF_OUT}`;
export const SYNTH_AMHARA_PAGE_OUT = `https://receipt.amharabank.com.et/?trx=${SYNTH_AMHARA_REF_OUT}`;
export const SYNTH_AMHARA_QR = JSON.stringify({ transactionId: SYNTH_AMHARA_REF_OUT, creditAccountNo: "1000000000002" });

/** Outgoing IPS transfer: the counterparty is in receiverName / reveiverAccount (sic). */
export const SYNTH_AMHARA_OUTGOING = {
  status: true,
  data: {
    netChargeAmount: "ETB30",
    dateTime: "2601011430",
    amount: "1250.00",
    debitAccount: "1000000000001",
    creditorName: "A2A Transfer - ETH Outgoing",
    transactionReference: SYNTH_AMHARA_REF_OUT,
    city: "TEST CITY",
    otherBankName: "Commercial Bank of Ethiopia",
    receiverName: "TEST RECEIVER TWO",
    drChargeAmount: "ETB1.50",
    branchName: "TEST BRANCH",
    woreda: "TEST -01",
    transactionDesc: "IPS Outgoing Txn",
    totalAmount: "ETB1286.00",
    subCity: "TEST",
    otherBankBic: "CBETETAA",
    street: "TEST -01",
    bookingDate: "20260102",
    creditAccountId: "ETB0000000000001",
    reveiverAccount: "1000000000002",
    currencyId: "ETB",
    taxAmount: "ETB4.50",
    debitorName: "TEST PAYER ONE",
    status: "MAT",
  },
};

/** Incoming IPS transfer: the counterparty is in sendorName / sendorAccount (sic). */
export const SYNTH_AMHARA_INCOMING = {
  status: true,
  data: {
    netChargeAmount: "ETB0",
    dateTime: "2601020915",
    amount: "800.00",
    debitAccount: "ETB0000000000002",
    creditorName: "TEST RECEIVER THREE",
    transactionReference: SYNTH_AMHARA_REF_IN,
    city: "TEST CITY",
    otherBankName: "Commercial Bank of Ethiopia",
    sendorAccount: "1000000000003",
    branchName: "TEST BRANCH",
    woreda: "TEST -01",
    transactionDesc: "IPS Incoming Txn",
    totalAmount: "ETB800.00",
    subCity: "TEST",
    otherBankBic: "CBETETAA",
    sendorName: "TEST SENDER FOUR",
    street: "TEST -01",
    bookingDate: "20260102",
    creditAccountId: "1000000000004",
    currencyId: "ETB",
    debitorName: "A2A Transfer - ETH Incoming",
    status: "MAT",
  },
};

export const SYNTH_AMHARA_NOT_FOUND = { status: false, message: "Internal server error." };
export const SYNTH_AMHARA_INVALID = { status: false, message: "Invalid input." };

export const json = (v: unknown) => JSON.stringify(v);
