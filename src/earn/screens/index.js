import EarnHomeScreen from './EarnHomeScreen';
import EarnDetailScreen from './EarnDetailScreen';
import EarnDepositScreen from './EarnDepositScreen';
import TransactionStatusScreen from './TransactionStatusScreen';
import PositionScreen from './PositionScreen';
import WithdrawScreen from './WithdrawScreen';
import TradeHistoryScreen from './TradeHistoryScreen';

const earnScreens = {
  EarnHome: EarnHomeScreen,
  EarnDetail: EarnDetailScreen,
  EarnDeposit: EarnDepositScreen,
  TransactionStatus: TransactionStatusScreen,
  Position: PositionScreen,
  Withdraw: WithdrawScreen,
  TradeHistory: TradeHistoryScreen,
};

export default earnScreens;

export {
  EarnHomeScreen,
  EarnDetailScreen,
  EarnDepositScreen,
  TransactionStatusScreen,
  PositionScreen,
  WithdrawScreen,
  TradeHistoryScreen,
};
