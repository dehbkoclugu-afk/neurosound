from pathlib import Path

def change(name, before, after):
    p = Path(name)
    s = p.read_text()
    assert before in s, before
    p.write_text(s.replace(before, after))

change('i18n/index.ts', 'const supportedLanguage = deviceLanguageOrDefault;', "const supportedLanguage = 'tr';")
change('stores/settingsStore.ts', 'language: deviceLanguageOrDefault,', "language: 'tr',")
change('stores/settingsStore.ts', 'hasSeenOnboarding: false,', 'hasSeenOnboarding: true,')
change('app/_layout.tsx', '<PremiumSync />', '')
change('app/_layout.tsx', 'void configureMeasurement().catch(() => {});', 'return;')
p='app/paywall.tsx'
change(p, "import { fetchProducts, requestPurchase, ErrorCode } from 'expo-iap';", """
const ErrorCode = { UserCancelled: 'cancel' };
const requestPurchase = async () => {throw new Error('Screenshots only')};
function fetchProducts({type}) {
  if (type === 'in-app') return Promise.resolve([{id:'premium_lifetime',displayPrice:'₺999,99',price:999.99,currency:'TRY'}]);
  const phase = (priceAmountMicros,formattedPrice,billingPeriod,recurrenceMode=1) => ({
    priceAmountMicros,formattedPrice,billingPeriod,recurrenceMode,
    billingCycleCount:recurrenceMode===1?0:1,priceCurrencyCode:'TRY'
  });
  const offer = (basePlanId,offerId,...pricingPhaseList) => ({
    basePlanId,offerId,offerToken:offerId||basePlanId,pricingPhases:{pricingPhaseList}
  });
  const year=phase('499990000','₺499,99','P1Y');
  return Promise.resolve([
    {id:'premium_yearly',subscriptionOfferDetailsAndroid:[
      offer('yearly',null,year),
      offer('yearly','free-trial-7d',phase('0','₺0','P7D',2),year),
      offer('yearly','852hz-3d-half-year1',phase('250000000','₺250,00','P1Y',2),year)
    ]},
    {id:'premium_monthly',subscriptionOfferDetailsAndroid:[
      offer('monthly',null,phase('99990000','₺99,99','P1M'))
    ]}
  ]);
}
""")
change(p, 'const iapConnected = usePremiumStore((s) => s.connected);','const iapConnected = true;')
change(p, 'eligibleForOffer()', "Promise.resolve(params.offer === '1')")
change(p, '[iapConnected, retryTick, isOnboarding]', '[iapConnected, retryTick, isOnboarding, params.offer]')


h='hooks/use-loyalty-prompt.ts'
mock=Path(p).read_text().split("const ErrorCode = { UserCancelled: 'cancel' };")[1].split("const iapConnected = true;")[0]
mock=mock[mock.index('function fetchProducts'):].split("\n}\n",1)[0]+"\n}\n"
change(h, "import { fetchProducts } from 'expo-iap';", mock)
change(h, 'const connected = usePremiumStore(s => s.connected);','const connected = true;')
change(h, 'await eligibleForOffer()', 'true')
change(h, 'let shown = false;', 'let shown = true;')
change('lib/offerMetrics.ts', 'if (sending.has(event)) return;', 'return;')
