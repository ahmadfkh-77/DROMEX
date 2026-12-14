import { PixelRatio, Text, View, type TextStyle } from 'react-native';

import { SLIP_FONT, SLIP_SPACE, type SlipBlock } from '../../services/receiptSlip';

/**
 * DEC-562. One text segment of the picture receipt, black on white. Sizes are written in printer dots and divided
 * by the screen's pixel ratio, so the captured picture is exactly the paper's width with nothing rescaled.
 */
export function ReceiptSlipView({ blocks, dots }: { blocks: SlipBlock[]; dots: number }) {
  const ratio = PixelRatio.get();
  const dp = (value: number) => value / ratio;
  const type = (size: number, bold = false, lineHeight = 1.3): TextStyle => ({ color: '#000', fontSize: dp(size), lineHeight: dp(size * lineHeight), fontWeight: bold ? '700' : '400' });
  return (
    <View collapsable={false} style={{ width: dp(dots), backgroundColor: '#FFF', paddingVertical: dp(2) }}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'companyName': return <Text key={index} allowFontScaling={false} style={[type(SLIP_FONT.company, true, 1.15), { textAlign: 'center', marginBottom: dp(6) }]}>{block.text}</Text>;
          case 'center': return <Text key={index} allowFontScaling={false} style={[type(SLIP_FONT.body, block.bold), { textAlign: 'center' }]}>{block.text}</Text>;
          case 'title': return <Text key={index} allowFontScaling={false} style={[type(SLIP_FONT.title, true), { textAlign: 'center', letterSpacing: dp(2), marginBottom: dp(8) }]}>{block.text}</Text>;
          case 'gap': return <View key={index} style={{ height: dp(SLIP_SPACE.gap) }} />;
          case 'divider': return (
            <View key={index} style={{ flexDirection: 'row', overflow: 'hidden', height: dp(3), marginVertical: dp(SLIP_SPACE.divider) }}>
              {Array.from({ length: Math.ceil(dots / 16) }, (_, dash) => <View key={dash} style={{ width: dp(10), height: dp(3), marginRight: dp(6), backgroundColor: '#000' }} />)}
            </View>
          );
          case 'box': return (
            <View key={index} style={{ borderWidth: dp(4), borderColor: '#000', paddingTop: dp(6), paddingHorizontal: dp(4), paddingBottom: dp(8), marginVertical: dp(10) }}>
              <Text allowFontScaling={false} style={[type(SLIP_FONT.boxLabel), { textAlign: 'center', letterSpacing: dp(1) }]}>{block.label}</Text>
              <Text allowFontScaling={false} style={[type(SLIP_FONT.box, true, 1.15), { textAlign: 'center' }]}>{block.value}</Text>
            </View>
          );
          case 'row': return (
            <View key={index} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: dp(SLIP_SPACE.row) }}>
              <Text allowFontScaling={false} style={[type(block.strong ? SLIP_FONT.strong : SLIP_FONT.body, block.strong), { maxWidth: `${SLIP_FONT.labelMaxShare * 100}%`, marginRight: dp(SLIP_FONT.rowGap) }]}>{block.label}</Text>
              <Text allowFontScaling={false} numberOfLines={block.oneLine ? 1 : undefined} adjustsFontSizeToFit={block.oneLine} style={[type(block.valueSize, true), { flex: 1, textAlign: 'right' }]}>{block.value}</Text>
            </View>
          );
        }
      })}
    </View>
  );
}
