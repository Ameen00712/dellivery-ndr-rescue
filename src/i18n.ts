import type { Lang, Slot } from './types';

type Vars = Record<string, string | number | undefined | null>;

function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

const EN: Record<string, string> = {
  open_CUSTOMER_NOT_REACHABLE:
    'Hi {name}, your {brand} order could not be delivered because you were not available. Would you like us to try again? Tell me a day and a time: morning, afternoon or evening.',
  open_ADDRESS_ISSUE:
    'Hi {name}, the address for your {brand} order is incomplete. Please send the house or flat number, full address, a nearby landmark, and the 6-digit pincode.',
  open_CUSTOMER_REFUSED:
    'Hi {name}, your {brand} order was not accepted at delivery. Would you like us to try again? You can pick a new day and time, pay online instead, or confirm a return.',
  open_FUTURE_DELIVERY_REQUESTED:
    'Hi {name}, you asked us to deliver your {brand} order later. Please pick a day and a time: morning, afternoon or evening. We can deliver today or in the next 3 days, and not on Sunday.',
  open_COD_NOT_READY:
    'Hi {name}, cash was not ready for your {brand} order at delivery. We can try again, or you can pay online instead. Would you like to pay online?',
  reminder:
    'Hi {name}, a quick reminder about your {brand} order. Please reply with a new day and time, a corrected address, or YES to pay online. If you do not need the order, reply RETURN.',
  opt_out:
    'You have opted out. We will not send you more messages about this delivery. For help, contact Dellivery support.',
  abuse:
    'I am sorry this has upset you. I will close this chat here and will not send more messages. For further help, please contact Dellivery support.',
  unclear:
    'I did not understand that. I can help you book a re-attempt, correct the address, switch to online payment, or confirm a return. What would you like to do?',
  pending_retry: 'Please reply YES to confirm, or NO to change it.',
  handoff:
    'I am passing this chat to our delivery team. A team member will review it and contact you. You do not need to reply again.',
  offtopic:
    'I can only help with your delivery. Would you like to book a re-attempt, correct the address, pay online, or confirm a return?',
  no_promise:
    'I am sorry, I cannot offer a refund, discount, or free delivery. I can book a re-attempt or arrange a return. Which would you prefer?',
  confirm_prepaid:
    'I can switch your {brand} order to online payment. Cash on delivery will be removed, and we will send a payment link for {cod}. Please reply YES to confirm.',
  done_prepaid: 'Done. Your order is now set for online payment. Please pay using this link: {link}',
  confirm_rto:
    'I understand. I will mark your {brand} order for return, and there will be no more delivery attempts. Please reply YES to confirm.',
  done_rto: 'Done. Your order is marked for return. You do not need to do anything else.',
  ask_address:
    'Please send the full address with the house or flat number, a nearby landmark, and the 6-digit pincode. Example: Flat 4B, Lake View Apartments, near SBI ATM, pincode 560001.',
  bad_pincode:
    'The pincode {pin} is not a valid 6-digit pincode. I have saved the rest of the address. Please send the correct 6-digit pincode.',
  not_serviceable:
    'We do not deliver to pincode {pin}. I have saved the rest of the address. Please send another pincode where someone can receive the order.',
  pincode_unavailable:
    'I could not check this pincode right now. I have passed this chat to our delivery team, and they will confirm it with you.',
  confirm_address:
    'Please check your new address: {line1}, landmark: {landmark}, city: {city}, pincode: {pin}. Reply YES to save it, or NO to change it.',
  done_address: 'Done. Your delivery address is updated. We will deliver the order to the new address.',
  ask_day_slot:
    'Sure. Which day and time should we come? We can deliver today or in the next 3 days, not on Sunday. Slots are morning, afternoon or evening.',
  ask_slot: 'I have {date}. Which time works: morning, afternoon or evening?',
  too_far:
    'I can book only from {min} to {max}. Sundays are not available. Please choose a day and a time in that range.',
  confirm_reattempt:
    'I can book a re-attempt for {date}, {slot} slot. Please reply YES to confirm, or NO to change it.',
  sunday_shift: 'Sunday is not a delivery day, so I moved it to {date}.',
  done_reattempt: 'Done. Your re-attempt is booked for {date}, {slot} slot. Thank you.',
  cancelled_change: 'Okay, I cancelled that change. Tell me what you would like to do: re-attempt, address change, online payment, or return.',
  action_not_allowed: 'I cannot make that change for this brand. I can help with another delivery option or pass this chat to our team.',
  write_failed:
    'I could not save this change right now. Our delivery team will check it and confirm with you. Please do not pay or change anything until they contact you.',
  already_resolved: 'This delivery is already updated. For another change, our delivery team will help you.',
  greeting: 'Hello {name}. I am the Dellivery assistant for your {brand} order. How can I help with this delivery today?',
  slot_morning: 'morning',
  slot_afternoon: 'afternoon',
  slot_evening: 'evening',
};

const HI: Record<string, string> = {
  open_CUSTOMER_NOT_REACHABLE:
    'नमस्ते {name}, आपका {brand} का ऑर्डर डिलीवरी के समय आप घर पर न होने के कारण नहीं हो सका। क्या हम दोबारा भेज सकते हैं? कृपया दिन और समय बताएं: सुबह, दोपहर या शाम।',
  open_ADDRESS_ISSUE:
    'नमस्ते {name}, {brand} के ऑर्डर का पता अधूरा है। कृपया मकान या फ्लैट नंबर, पूरा पता, आस-पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।',
  open_CUSTOMER_REFUSED:
    'नमस्ते {name}, {brand} का ऑर्डर डिलीवरी के समय नहीं लिया गया। क्या हम दोबारा भेजें? आप नया दिन और समय चुन सकते हैं, ऑनलाइन भुगतान कर सकते हैं, या वापसी की पुष्टि कर सकते हैं।',
  open_FUTURE_DELIVERY_REQUESTED:
    'नमस्ते {name}, आपने {brand} के ऑर्डर की डिलीवरी बाद में मंगाई थी। कृपया दिन और समय चुनें: सुबह, दोपहर या शाम। हम आज या अगले 3 दिनों में डिलीवरी कर सकते हैं। रविवार को डिलीवरी नहीं होती।',
  open_COD_NOT_READY:
    'नमस्ते {name}, {brand} के ऑर्डर के लिए डिलीवरी के समय नकद तैयार नहीं था। हम दोबारा भेज सकते हैं, या आप ऑनलाइन भुगतान कर सकते हैं। क्या आप ऑनलाइन भुगतान करना चाहेंगे?',
  reminder:
    'नमस्ते {name}, आपके {brand} ऑर्डर की याद दिलाने के लिए छोटा संदेश। कृपया नया दिन और समय, सही पता भेजें, या ऑनलाइन भुगतान के लिए YES लिखें। ऑर्डर नहीं चाहिए तो RETURN लिखें।',
  opt_out:
    'आपने संदेश बंद कर दिए हैं। हम इस डिलीवरी के बारे में आपको और संदेश नहीं भेजेंगे। मदद के लिए Dellivery सपोर्ट से संपर्क करें।',
  abuse:
    'मुझे खेद है कि इससे आपको परेशानी हुई। मैं यह चैट यहीं बंद कर रहा हूँ और और संदेश नहीं भेजूँगा। आगे की मदद के लिए कृपया Dellivery सपोर्ट से संपर्क करें।',
  unclear:
    'मैं यह समझ नहीं पाया। मैं दोबारा डिलीवरी का समय, सही पता, ऑनलाइन भुगतान, या वापसी की पुष्टि में मदद कर सकता हूँ। आप क्या करना चाहेंगे?',
  pending_retry: 'पुष्टि के लिए YES लिखें, या बदलने के लिए NO लिखें।',
  handoff:
    'मैं यह चैट हमारी डिलीवरी टीम को भेज रहा हूँ। टीम का सदस्य इसे देखकर आपसे संपर्क करेगा। आपको दोबारा लिखने की जरूरत नहीं है।',
  offtopic:
    'मैं केवल आपकी डिलीवरी में मदद कर सकता हूँ। क्या आप दोबारा डिलीवरी, सही पता, ऑनलाइन भुगतान, या वापसी चाहते हैं?',
  no_promise:
    'माफ़ कीजिए, मैं रिफंड, छूट या मुफ्त डिलीवरी नहीं दे सकता। मैं दोबारा डिलीवरी या वापसी की व्यवस्था कर सकता हूँ। आपको क्या चाहिए?',
  confirm_prepaid:
    'मैं आपके {brand} ऑर्डर को ऑनलाइन भुगतान में बदल सकता हूँ। कैश ऑन डिलीवरी हट जाएगा, और हम {cod} के लिए भुगतान लिंक भेजेंगे। पुष्टि के लिए YES लिखें।',
  done_prepaid: 'हो गया। आपका ऑर्डर अब ऑनलाइन भुगतान पर सेट है। कृपया इस लिंक से भुगतान करें: {link}',
  confirm_rto:
    'मैं समझ गया। मैं आपके {brand} ऑर्डर को वापसी के लिए चिह्नित करूँगा, और डिलीवरी की कोई और कोशिश नहीं होगी। पुष्टि के लिए YES लिखें।',
  done_rto: 'हो गया। आपका ऑर्डर वापसी के लिए चिह्नित है। आपको और कुछ नहीं करना है।',
  ask_address:
    'कृपया मकान या फ्लैट नंबर, आस-पास का लैंडमार्क और 6 अंकों का पिनकोड के साथ पूरा पता भेजें। उदाहरण: Flat 4B, Lake View Apartments, SBI ATM के पास, पिनकोड 560001।',
  bad_pincode:
    'पिनकोड {pin} वैध 6 अंकों का पिनकोड नहीं है। मैंने बाकी पता सुरक्षित रखा है। कृपया सही 6 अंकों का पिनकोड भेजें।',
  not_serviceable:
    'हम पिनकोड {pin} पर डिलीवरी नहीं करते। मैंने बाकी पता सुरक्षित रखा है। कृपया ऐसा दूसरा पिनकोड भेजें जहाँ कोई ऑर्डर ले सके।',
  pincode_unavailable:
    'मैं अभी यह पिनकोड जांच नहीं सका। मैंने यह चैट हमारी डिलीवरी टीम को भेज दी है, वे आपसे पुष्टि करेंगे।',
  confirm_address:
    'कृपया अपना नया पता जांचें: {line1}, लैंडमार्क: {landmark}, शहर: {city}, पिनकोड: {pin}। सहेजने के लिए YES लिखें, बदलने के लिए NO लिखें।',
  done_address: 'हो गया। आपका डिलीवरी पता अपडेट हो गया है। हम ऑर्डर नए पते पर डिलीवर करेंगे।',
  ask_day_slot:
    'ठीक है। हमें किस दिन और समय आना चाहिए? हम आज या अगले 3 दिनों में डिलीवरी कर सकते हैं, रविवार को नहीं। समय: सुबह, दोपहर या शाम।',
  ask_slot: 'मेरे पास {date} है। समय कौन सा ठीक है: सुबह, दोपहर या शाम?',
  too_far:
    'मैं केवल {min} से {max} तक समय दे सकता हूँ। रविवार उपलब्ध नहीं है। कृपया इस अवधि में दिन और समय चुनें।',
  confirm_reattempt:
    'मैं {date}, {slot} के लिए दोबारा डिलीवरी बुक कर सकता हूँ। पुष्टि के लिए YES लिखें, बदलने के लिए NO लिखें।',
  sunday_shift: 'रविवार को डिलीवरी नहीं होती, इसलिए मैंने इसे {date} कर दिया है।',
  done_reattempt: 'हो गया। आपकी दोबारा डिलीवरी {date}, {slot} के लिए बुक है। धन्यवाद।',
  cancelled_change: 'ठीक है, मैंने वह बदलाव रद्द कर दिया। बताएं आप क्या चाहते हैं: दोबारा डिलीवरी, पता बदलाव, ऑनलाइन भुगतान, या वापसी।',
  action_not_allowed: 'मैं इस ब्रांड के लिए यह बदलाव नहीं कर सकता। मैं दूसरा डिलीवरी विकल्प दे सकता हूँ या यह चैट हमारी टीम को भेज सकता हूँ।',
  write_failed:
    'मैं यह बदलाव अभी सुरक्षित नहीं कर सका। हमारी डिलीवरी टीम इसे जांचकर आपसे पुष्टि करेगी। जब तक वे संपर्क न करें, कृपया कुछ भी भुगतान या बदलाव न करें।',
  already_resolved: 'यह डिलीवरी पहले ही अपडेट हो चुकी है। किसी और बदलाव के लिए हमारी डिलीवरी टीम मदद करेगी।',
  greeting: 'नमस्ते {name}। मैं आपके {brand} ऑर्डर के लिए Dellivery सहायक हूँ। आज इस डिलीवरी में मैं कैसे मदद कर सकता हूँ?',
  slot_morning: 'सुबह',
  slot_afternoon: 'दोपहर',
  slot_evening: 'शाम',
};

const HINGLISH: Record<string, string> = {
  open_CUSTOMER_NOT_REACHABLE:
    'Hi {name}, aapka {brand} ka order delivery ke time aap ghar par na hone ki wajah se nahi ho paya. Kya hum dobara bhej sakte hain? Din aur time batayein: subah, dopahar ya shaam.',
  open_ADDRESS_ISSUE:
    'Hi {name}, {brand} ke order ka address adhura hai. Kripya house ya flat number, poora address, paas ka landmark, aur 6 digit ka pincode bhejein.',
  open_CUSTOMER_REFUSED:
    'Hi {name}, {brand} ka order delivery ke waqt accept nahi hua. Kya hum dobara bhejein? Aap naya din aur time chun sakte hain, online pay kar sakte hain, ya return confirm kar sakte hain.',
  open_FUTURE_DELIVERY_REQUESTED:
    'Hi {name}, aapne {brand} ke order ki delivery baad mein maangi thi. Kripya din aur time chunein: subah, dopahar ya shaam. Hum aaj ya agle 3 din mein deliver kar sakte hain, Sunday ko nahi.',
  open_COD_NOT_READY:
    'Hi {name}, {brand} ke order ke liye delivery ke waqt cash ready nahi tha. Hum dobara bhej sakte hain, ya aap online pay kar sakte hain. Kya aap online payment karenge?',
  reminder:
    'Hi {name}, aapke {brand} order ka chhota reminder. Kripya naya din aur time, sahi address bhejein, ya online payment ke liye YES likhein. Order nahi chahiye toh RETURN likhein.',
  opt_out:
    'Aapne messages band kar diye hain. Hum is delivery ke baare mein aapko aur message nahi bhejenge. Madad ke liye Dellivery support se contact karein.',
  abuse:
    'Mujhe khed hai ki isse aapko pareshani hui. Main yeh chat yahin band kar raha hoon aur aur message nahi bhejunga. Aage madad ke liye Dellivery support se contact karein.',
  unclear:
    'Main yeh samajh nahi paya. Main dobara delivery ka time, sahi address, online payment, ya return confirm karne mein madad kar sakta hoon. Aap kya karna chahenge?',
  pending_retry: 'Confirm karne ke liye YES likhein, ya badalne ke liye NO likhein.',
  handoff:
    'Main yeh chat hamari delivery team ko bhej raha hoon. Team ka member ise dekhkar aapse contact karega. Aapko dobara likhne ki zaroorat nahi hai.',
  offtopic:
    'Main sirf aapki delivery mein madad kar sakta hoon. Kya aap dobara delivery, sahi address, online payment, ya return chahte hain?',
  no_promise:
    'Maaf kijiye, main refund, discount ya free delivery nahi de sakta. Main dobara delivery ya return arrange kar sakta hoon. Aapko kya chahiye?',
  confirm_prepaid:
    'Main aapke {brand} order ko online payment mein badal sakta hoon. Cash on delivery hat jayega, aur hum {cod} ke liye payment link bhejenge. Confirm karne ke liye YES likhein.',
  done_prepaid: 'Ho gaya. Aapka order ab online payment par set hai. Kripya is link se pay karein: {link}',
  confirm_rto:
    'Main samajh gaya. Main aapke {brand} order ko return ke liye mark karunga, aur delivery ki aur koi koshish nahi hogi. Confirm karne ke liye YES likhein.',
  done_rto: 'Ho gaya. Aapka order return ke liye mark hai. Aapko aur kuch nahi karna hai.',
  ask_address:
    'Kripya house ya flat number, paas ka landmark, aur 6 digit pincode ke saath poora address bhejein. Example: Flat 4B, Lake View Apartments, SBI ATM ke paas, pincode 560001.',
  bad_pincode:
    'Pincode {pin} valid 6 digit ka pincode nahi hai. Maine baaki address save kar liya hai. Kripya sahi 6 digit ka pincode bhejein.',
  not_serviceable:
    'Hum pincode {pin} par delivery nahi karte. Maine baaki address save kar liya hai. Kripya doosra pincode bhejein jahan koi order le sake.',
  pincode_unavailable:
    'Main abhi yeh pincode check nahi kar paya. Maine yeh chat hamari delivery team ko bhej di hai, woh aapse confirm karenge.',
  confirm_address:
    'Kripya apna naya address check karein: {line1}, landmark: {landmark}, city: {city}, pincode: {pin}. Save karne ke liye YES likhein, badalne ke liye NO likhein.',
  done_address: 'Ho gaya. Aapka delivery address update ho gaya hai. Hum order naye address par deliver karenge.',
  ask_day_slot:
    'Theek hai. Hum kis din aur time aayein? Hum aaj ya agle 3 din mein deliver kar sakte hain, Sunday ko nahi. Time: subah, dopahar ya shaam.',
  ask_slot: 'Mere paas {date} hai. Time kaunsa theek hai: subah, dopahar ya shaam?',
  too_far:
    'Main sirf {min} se {max} tak time de sakta hoon. Sunday available nahi hai. Kripya is range mein din aur time chunein.',
  confirm_reattempt:
    'Main {date}, {slot} ke liye re-attempt book kar sakta hoon. Confirm karne ke liye YES likhein, badalne ke liye NO likhein.',
  sunday_shift: 'Sunday ko delivery nahi hoti, isliye maine ise {date} kar diya hai.',
  done_reattempt: 'Ho gaya. Aapka re-attempt {date}, {slot} ke liye book hai. Dhanyavaad.',
  cancelled_change: 'Theek hai, maine woh change cancel kar diya. Batayein aap kya chahte hain: re-attempt, address change, online payment, ya return.',
  action_not_allowed: 'Main is brand ke liye yeh change nahi kar sakta. Main doosra delivery option de sakta hoon ya yeh chat hamari team ko bhej sakta hoon.',
  write_failed:
    'Main yeh change abhi save nahi kar paya. Hamari delivery team ise check karke aapse confirm karegi. Jab tak woh contact na karein, kripya kuch bhi pay ya change na karein.',
  already_resolved: 'Yeh delivery pehle hi update ho chuki hai. Kisi aur change ke liye hamari delivery team madad karegi.',
  greeting: 'Hello {name}. Main aapke {brand} order ke liye Dellivery assistant hoon. Aaj is delivery mein main kaise madad kar sakta hoon?',
  slot_morning: 'subah',
  slot_afternoon: 'dopahar',
  slot_evening: 'shaam',
};

const TA: Record<string, string> = {
  open_CUSTOMER_NOT_REACHABLE:
    'வணக்கம் {name}, நீங்கள் வீட்டில் இல்லாததால் உங்கள் {brand} ஆர்டரை டெலிவரி செய்ய முடியவில்லை. மீண்டும் அனுப்பலாமா? தேதி மற்றும் நேரம் சொல்லுங்கள்: காலை, மதியம் அல்லது மாலை.',
  open_ADDRESS_ISSUE:
    'வணக்கம் {name}, {brand} ஆர்டரின் முகவரி முழுமையாக இல்லை. வீட்டு எண் அல்லது பிளாட் எண், முழு முகவரி, அருகில் உள்ள அடையாளம், மற்றும் 6 இலக்க பின்கோடை அனுப்புங்கள்.',
  open_CUSTOMER_REFUSED:
    'வணக்கம் {name}, {brand} ஆர்டர் டெலிவரியின் போது பெறப்படவில்லை. மீண்டும் அனுப்பலாமா? புதிய நாள் மற்றும் நேரம் சொல்லலாம், ஆன்லைனில் பணம் செலுத்தலாம், அல்லது திரும்ப அனுப்புவதை உறுதி செய்யலாம்.',
  open_FUTURE_DELIVERY_REQUESTED:
    'வணக்கம் {name}, {brand} ஆர்டரை பிறகு டெலிவரி செய்யச் சொன்னீர்கள். ஒரு நாள் மற்றும் நேரம் சொல்லுங்கள்: காலை, மதியம் அல்லது மாலை. இன்று அல்லது அடுத்த 3 நாட்களில் டெலிவரி செய்யலாம். ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.',
  open_COD_NOT_READY:
    'வணக்கம் {name}, {brand} ஆர்டருக்கு டெலிவரியின் போது பணம் தயாராக இல்லை. மீண்டும் அனுப்பலாம், அல்லது ஆன்லைனில் பணம் செலுத்தலாம். ஆன்லைனில் செலுத்த விரும்புகிறீர்களா?',
  reminder:
    'வணக்கம் {name}, உங்கள் {brand} ஆர்டர் பற்றிய சிறு நினைவூட்டல். புதிய நாள் மற்றும் நேரம், சரியான முகவரி அனுப்புங்கள், அல்லது ஆன்லைன் பணத்திற்கு YES எழுதுங்கள். ஆர்டர் வேண்டாம் என்றால் RETURN எழுதுங்கள்.',
  opt_out:
    'நீங்கள் செய்திகளை நிறுத்திவிட்டீர்கள். இந்த டெலிவரி பற்றி உங்களுக்கு மேற்கொண்டு செய்திகள் அனுப்ப மாட்டோம். உதவிக்கு Dellivery ஆதரவைத் தொடர்பு கொள்ளுங்கள்.',
  abuse:
    'இதனால் உங்களுக்கு வருத்தம் ஏற்பட்டதற்கு மன்னிக்கவும். இந்த அரட்டையை இங்கே நிறுத்துகிறேன், மேற்கொண்டு செய்திகள் அனுப்ப மாட்டேன். மேலும் உதவிக்கு Dellivery ஆதரவைத் தொடர்பு கொள்ளுங்கள்.',
  unclear:
    'எனக்கு அது புரியவில்லை. மீண்டும் டெலிவரி நேரம், சரியான முகவரி, ஆன்லைன் பணம், அல்லது திரும்ப அனுப்புவதை உறுதி செய்ய உதவ முடியும். நீங்கள் என்ன செய்ய விரும்புகிறீர்கள்?',
  pending_retry: 'உறுதி செய்ய YES எழுதுங்கள், மாற்ற NO எழுதுங்கள்.',
  handoff:
    'இந்த அரட்டையை எங்கள் டெலிவரி குழுவுக்கு அனுப்புகிறேன். குழு உறுப்பினர் இதைப் பார்த்து உங்களைத் தொடர்பு கொள்வார். மீண்டும் எழுத வேண்டியதில்லை.',
  offtopic:
    'நான் உங்கள் டெலிவரிக்கு மட்டுமே உதவ முடியும். மீண்டும் டெலிவரி, சரியான முகவரி, ஆன்லைன் பணம், அல்லது திரும்ப அனுப்புவதா?',
  no_promise:
    'மன்னிக்கவும், நான் பணத்தைத் திருப்பித் தருவது, தள்ளுபடி, அல்லது இலவச டெலிவரி வழங்க முடியாது. மீண்டும் டெலிவரி அல்லது திரும்ப அனுப்புவதை ஏற்பாடு செய்யலாம். எது வேண்டும்?',
  confirm_prepaid:
    'உங்கள் {brand} ஆர்டரை ஆன்லைன் பணத்திற்கு மாற்றலாம். கேஷ் ஆன் டெலிவரி நீங்கும், {cod} தொகைக்கு பணம் செலுத்தும் இணைப்பை அனுப்புவோம். உறுதி செய்ய YES எழுதுங்கள்.',
  done_prepaid: 'முடிந்தது. உங்கள் ஆர்டர் இப்போது ஆன்லைன் பணத்திற்கு அமைக்கப்பட்டுள்ளது. இந்த இணைப்பில் செலுத்துங்கள்: {link}',
  confirm_rto:
    'புரிகிறது. உங்கள் {brand} ஆர்டரை திரும்ப அனுப்புவதற்கு குறிக்கிறேன், மேற்கொண்டு டெலிவரி முயற்சிகள் இல்லை. உறுதி செய்ய YES எழுதுங்கள்.',
  done_rto: 'முடிந்தது. உங்கள் ஆர்டர் திரும்ப அனுப்புவதற்கு குறிக்கப்பட்டுள்ளது. வேறு எதுவும் செய்ய வேண்டியதில்லை.',
  ask_address:
    'வீட்டு எண் அல்லது பிளாட் எண், அருகில் உள்ள அடையாளம், மற்றும் 6 இலக்க பின்கோடுடன் முழு முகவரியை அனுப்புங்கள். உதாரணம்: Flat 4B, Lake View Apartments, SBI ATM அருகில், பின்கோடு 560001.',
  bad_pincode:
    'பின்கோடு {pin} சரியான 6 இலக்க பின்கோடு இல்லை. மற்ற முகவரியைச் சேமித்துள்ளேன். சரியான 6 இலக்க பின்கோடை அனுப்புங்கள்.',
  not_serviceable:
    'பின்கோடு {pin} பகுதிக்கு டெலிவரி இல்லை. மற்ற முகவரியைச் சேமித்துள்ளேன். ஆர்டரைப் பெறக்கூடிய வேறு பின்கோடை அனுப்புங்கள்.',
  pincode_unavailable:
    'இப்போது இந்த பின்கோடைச் சரிபார்க்க முடியவில்லை. இந்த அரட்டையை எங்கள் டெலிவரி குழுவுக்கு அனுப்பியுள்ளேன், அவர்கள் உங்களிடம் உறுதி செய்வார்கள்.',
  confirm_address:
    'உங்கள் புதிய முகவரியைச் சரிபார்க்கவும்: {line1}, அடையாளம்: {landmark}, நகரம்: {city}, பின்கோடு: {pin}. சேமிக்க YES எழுதுங்கள், மாற்ற NO எழுதுங்கள்.',
  done_address: 'முடிந்தது. உங்கள் டெலிவரி முகவரி புதுப்பிக்கப்பட்டது. ஆர்டரை புதிய முகவரிக்கு டெலிவரி செய்வோம்.',
  ask_day_slot:
    'சரி. எந்த நாள் மற்றும் நேரத்தில் வர வேண்டும்? இன்று அல்லது அடுத்த 3 நாட்களில் டெலிவரி செய்யலாம், ஞாயிற்றுக்கிழமை இல்லை. நேரம்: காலை, மதியம் அல்லது மாலை.',
  ask_slot: 'என்னிடம் {date} உள்ளது. எந்த நேரம் சரி: காலை, மதியம் அல்லது மாலை?',
  too_far:
    'நான் {min} முதல் {max} வரை மட்டுமே முன்பதிவு செய்ய முடியும். ஞாயிற்றுக்கிழமை கிடையாது. அந்த வரம்பில் ஒரு நாள் மற்றும் நேரம் சொல்லுங்கள்.',
  confirm_reattempt:
    '{date}, {slot} நேரத்திற்கு மீண்டும் டெலிவரி முன்பதிவு செய்யலாம். உறுதி செய்ய YES எழுதுங்கள், மாற்ற NO எழுதுங்கள்.',
  sunday_shift: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை, எனவே அதை {date}க்கு மாற்றியுள்ளேன்.',
  done_reattempt: 'முடிந்தது. உங்கள் மீண்டும் டெலிவரி {date}, {slot} நேரத்திற்கு முன்பதிவு செய்யப்பட்டது. நன்றி.',
  cancelled_change: 'சரி, அந்த மாற்றத்தை ரத்து செய்தேன். உங்களுக்கு என்ன வேண்டும்: மீண்டும் டெலிவரி, முகவரி மாற்றம், ஆன்லைன் பணம், அல்லது திரும்ப அனுப்புவதா?',
  action_not_allowed: 'இந்த பிராண்டுக்கு அந்த மாற்றத்தைச் செய்ய முடியாது. வேறு டெலிவரி வழியைச் சொல்லலாம் அல்லது இந்த அரட்டையை எங்கள் குழுவுக்கு அனுப்பலாம்.',
  write_failed:
    'இப்போது இந்த மாற்றத்தைச் சேமிக்க முடியவில்லை. எங்கள் டெலிவரி குழு இதைச் சரிபார்த்து உங்களிடம் உறுதி செய்வார்கள். அவர்கள் தொடர்பு கொள்ளும் வரை எதையும் செலுத்தவோ மாற்றவோ வேண்டாம்.',
  already_resolved: 'இந்த டெலிவரி ஏற்கனவே புதுப்பிக்கப்பட்டுள்ளது. வேறு மாற்றத்திற்கு எங்கள் டெலிவரி குழு உதவும்.',
  greeting: 'வணக்கம் {name}. உங்கள் {brand} ஆர்டருக்கு நான் Dellivery உதவியாளர். இன்று டெலிவரியில் எப்படி உதவலாம்?',
  slot_morning: 'காலை',
  slot_afternoon: 'மதியம்',
  slot_evening: 'மாலை',
};

const DICT: Record<Lang, Record<string, string>> = { en: EN, hi: HI, hinglish: HINGLISH, ta: TA };

export function t(key: string, lang: Lang, vars: Vars = {}): string {
  const dict = DICT[lang] || EN;
  return fill(dict[key] ?? EN[key] ?? key, vars);
}

export function tr(key: string, lang: Lang): string {
  return (DICT[lang] || EN)[key] ?? EN[key] ?? key;
}

const MONTHS: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  hinglish: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
};

const WEEKDAYS: Record<Lang, string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  hinglish: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  hi: ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'],
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
};

export function prettyDate(iso: string, lang: Lang): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[lang][d.getUTCMonth()]} (${WEEKDAYS[lang][d.getUTCDay()]})`;
}

export function slotLabel(slot: Slot, lang: Lang): string {
  return tr(`slot_${slot}`, lang);
}

// Used by tests: no reply template may ever promise money or a discount.
export function allTemplates(): string[] {
  return Object.values(DICT).flatMap((d) => Object.values(d));
}
