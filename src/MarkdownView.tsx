import React, { memo, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Platform, Pressable, ScrollView, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';

interface MarkdownViewProps {
  content: string;
  colors: any;
  isDark: boolean;
}

function MarkdownViewImpl({ content, colors, isDark }: MarkdownViewProps) {
  // Parsing runs on every streaming delta otherwise: memoise per content string
  // so unchanged messages are never re-tokenised while another one streams.
  const blocks = useMemo(() => (content ? parseMarkdownBlocks(content) : []), [content]);

  if (!content) return null;

  return (
    <View style={styles.container}>
      {blocks.map((block, idx) => (
        <RenderBlock key={`b-${idx}`} block={block} colors={colors} isDark={isDark} />
      ))}
    </View>
  );
}

export const MarkdownView = memo(MarkdownViewImpl);

type BlockType =
  | { type: 'codeblock'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'heading'; level: number; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'list-item'; ordered: boolean; prefix: string; text: string; indent: number }
  | { type: 'paragraph'; text: string };

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map(cell => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every(c => /^:?-{2,}:?$/.test(c));
}

function parseMarkdownBlocks(raw: string): BlockType[] {
  const lines = raw.split(/\r?\n/);
  const blocks: BlockType[] = [];

  let inCode = false;
  let codeLang = '';
  let codeBuffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check code fence
    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+-]*)/);
    if (fenceMatch) {
      if (inCode) {
        blocks.push({
          type: 'codeblock',
          lang: codeLang || 'code',
          code: codeBuffer.join('\n'),
        });
        inCode = false;
        codeLang = '';
        codeBuffer = [];
      } else {
        inCode = true;
        codeLang = fenceMatch[1] || '';
        codeBuffer = [];
      }
      continue;
    }

    if (inCode) {
      codeBuffer.push(line);
      continue;
    }

    // Markdown Table: header line + separator line (|---|---|) + body rows
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length) {
        const rowLine = lines[j];
        if (!rowLine.trim() || !rowLine.includes('|')) break;
        const cells = splitTableRow(rowLine);
        while (cells.length < headers.length) cells.push('');
        rows.push(cells.slice(0, headers.length));
        j++;
      }
      blocks.push({ type: 'table', headers, rows });
      i = j - 1;
      continue;
    }

    // Horizontal rule: --- or *** or ___
    if (/^(---|___|\*\*\*)\s*$/.test(line.trim())) {
      blocks.push({ type: 'hr' });
      continue;
    }

    // Heading: #, ##, ###
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      continue;
    }

    // Blockquote: group consecutive > lines
    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      const quoteLines = [quoteMatch[1]];
      while (i + 1 < lines.length) {
        const nextMatch = lines[i + 1].match(/^>\s?(.*)$/);
        if (!nextMatch) break;
        quoteLines.push(nextMatch[1]);
        i++;
      }
      blocks.push({
        type: 'blockquote',
        lines: quoteLines,
      });
      continue;
    }

    // List item: - or * or 1.
    const unorderedMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (unorderedMatch) {
      const indent = Math.min(3, Math.floor(unorderedMatch[1].length / 2));
      blocks.push({
        type: 'list-item',
        ordered: false,
        prefix: indent > 0 ? '◦' : '•',
        text: unorderedMatch[2],
        indent,
      });
      continue;
    }

    const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      const indent = Math.min(3, Math.floor(orderedMatch[1].length / 2));
      blocks.push({
        type: 'list-item',
        ordered: true,
        prefix: `${orderedMatch[2]}.`,
        text: orderedMatch[3],
        indent,
      });
      continue;
    }

    // Normal line / paragraph
    if (line.trim().length > 0) {
      blocks.push({
        type: 'paragraph',
        text: line,
      });
    }
  }

  // Flush remaining open code block if streaming
  if (inCode && codeBuffer.length > 0) {
    blocks.push({
      type: 'codeblock',
      lang: codeLang || 'code',
      code: codeBuffer.join('\n'),
    });
  }

  return blocks;
}

function RenderBlock({ block, colors, isDark }: { block: BlockType; colors: any; isDark: boolean }) {
  if (block.type === 'hr') {
    return <View style={[styles.hr, { backgroundColor: colors.stroke }]} />;
  }

  if (block.type === 'heading') {
    const fontSize = block.level === 1 ? 16.5 : block.level === 2 ? 15 : 13.8;
    const lineHeight = block.level === 1 ? 23 : block.level === 2 ? 21 : 20;
    const marginTop = block.level === 1 ? 8 : 5;
    return (
      <Text style={[styles.heading, { color: colors.text, fontSize, lineHeight, marginTop }]}>
        <FormattedInline text={block.text} colors={colors} isDark={isDark} />
      </Text>
    );
  }

  if (block.type === 'blockquote') {
    return (
      <View
        style={[
          styles.blockquote,
          {
            borderLeftColor: colors.primary,
            backgroundColor: isDark ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.03)',
          },
        ]}
      >
        {block.lines.map((qLine, qi) => (
          <Text key={`q-${qi}`} style={[styles.blockquoteText, { color: colors.muted }]}>
            <FormattedInline text={qLine} colors={colors} isDark={isDark} />
          </Text>
        ))}
      </View>
    );
  }

  if (block.type === 'list-item') {
    return (
      <View style={[styles.listItem, { paddingLeft: 4 + block.indent * 12 }]}>
        <Text style={[styles.listPrefix, { color: colors.primary }]}>{block.prefix}</Text>
        <Text style={[styles.listText, { color: colors.text }]}>
          <FormattedInline text={block.text} colors={colors} isDark={isDark} />
        </Text>
      </View>
    );
  }

  if (block.type === 'table') {
    return <TableBlock headers={block.headers} rows={block.rows} colors={colors} isDark={isDark} />;
  }

  if (block.type === 'codeblock') {
    return <CodeBlock lang={block.lang} code={block.code} colors={colors} isDark={isDark} />;
  }

  return (
    <Text style={[styles.paragraph, { color: colors.text }]}>
      <FormattedInline text={block.text} colors={colors} isDark={isDark} />
    </Text>
  );
}

function TableBlock({ headers, rows, colors, isDark }: { headers: string[]; rows: string[][]; colors: any; isDark: boolean }) {
  const headerBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.045)';
  const stripeBg = isDark ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.018)';
  const rowBorder = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';

  const colWidths = useMemo(() => {
    return headers.map((h, ci) => {
      const stripFmt = (s: string) => s.replace(/[*`~[\]()]/g, '');
      let maxLen = stripFmt(h).length;
      for (const r of rows) {
        maxLen = Math.max(maxLen, stripFmt(r[ci] || '').length);
      }
      return Math.min(240, Math.max(86, Math.round(maxLen * 7.2 + 24)));
    });
  }, [headers, rows]);

  return (
    <View style={[styles.tableWrap, { borderColor: isDark ? 'rgba(255,255,255,0.075)' : 'rgba(15,23,42,0.08)', backgroundColor: isDark ? 'rgba(0,0,0,0.18)' : 'rgba(15,23,42,0.025)' }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled contentContainerStyle={styles.tableScrollContent}>
        <View style={styles.tableInner}>
          <View style={[styles.tableRow, { backgroundColor: headerBg, borderBottomWidth: 1, borderBottomColor: rowBorder }]}>
            {headers.map((h, idx) => (
              <View key={`th-${idx}`} style={[styles.tableCell, { width: colWidths[idx] }, idx === headers.length - 1 && styles.tableCellLast]}>
                <Text style={[styles.tableHeaderText, { color: colors.text }]} selectable>
                  <FormattedInline text={h} colors={colors} isDark={isDark} />
                </Text>
              </View>
            ))}
          </View>
          {rows.map((row, rIdx) => (
            <View
              key={`tr-${rIdx}`}
              style={[
                styles.tableRow,
                rIdx % 2 === 1 && { backgroundColor: stripeBg },
                rIdx < rows.length - 1 && { borderBottomWidth: 1, borderBottomColor: rowBorder },
              ]}
            >
              {row.map((cell, cIdx) => (
                <View key={`td-${cIdx}`} style={[styles.tableCell, { width: colWidths[cIdx] }, cIdx === row.length - 1 && styles.tableCellLast]}>
                  <Text style={[styles.tableCellText, { color: colors.text }]} selectable>
                    <FormattedInline text={cell} colors={colors} isDark={isDark} />
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function CodeBlock({ lang, code, colors, isDark }: { lang: string; code: string; colors: any; isDark: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const codeBg = isDark ? 'rgba(11, 14, 20, 0.72)' : '#f4f6f8';
  const headerBg = isDark ? 'rgba(255, 255, 255, 0.035)' : 'rgba(15, 23, 42, 0.035)';
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.07)';

  return (
    <View style={[styles.codeBlockWrapper, { borderColor: borderCol, backgroundColor: codeBg }]}>
      <View style={[styles.codeHeader, { backgroundColor: headerBg, borderBottomColor: borderCol }]}>
        <Text style={[styles.codeLangText, { color: colors.muted }]}>{lang || 'code'}</Text>
        <Pressable
          role="button"
          accessibilityLabel={copied ? 'Code copied' : 'Copy code'}
          onPress={handleCopy}
          style={({ pressed, hovered }: any) => [
            styles.copyBtn,
            hovered && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
            pressed && { opacity: 0.65, transform: [{ scale: 0.96 }] },
          ]}
        >
          <Ionicons name={copied ? 'checkmark-outline' : 'copy-outline'} size={13} color={copied ? colors.good : colors.muted} />
          <Text style={[styles.copyText, { color: copied ? colors.good : colors.muted }]}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={true}
        nestedScrollEnabled
        contentContainerStyle={styles.codeScrollContent}
        style={styles.codeScrollView}
      >
        <Text style={[styles.codeText, { color: isDark ? '#e2e8f0' : '#1e293b' }]} selectable>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

function FormattedInline({ text, colors, isDark }: { text: string; colors: any; isDark: boolean }) {
  if (!text) return null;

  // Tokenize inline markdown: [label](url), **bold**, ~~strike~~, *italic*, `code`
  const regex = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*]+\*|`[^`]+`)/g;
  const parts = text.split(regex);

  const monoFont = Platform.select({
    web: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    default: 'monospace',
  });

  return (
    <>
      {parts.map((part, index) => {
        if (!part) return null;

        // Link: [label](https://...)
        const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
        if (linkMatch) {
          const [, label, href] = linkMatch;
          return (
            <Text
              key={`l-${index}`}
              role="link"
              onPress={() => { Linking.openURL(href).catch(() => undefined); }}
              style={{
                color: colors.primary2 || colors.primary,
                textDecorationLine: 'underline',
                fontWeight: '600',
              }}
            >
              {label}
            </Text>
          );
        }

        // Bold: **text**
        if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
          const inner = part.slice(2, -2);
          return (
            <Text key={`b-${index}`} style={{ fontWeight: '700', color: colors.text }}>
              {inner}
            </Text>
          );
        }

        // Strikethrough: ~~text~~
        if (part.startsWith('~~') && part.endsWith('~~') && part.length >= 4) {
          const inner = part.slice(2, -2);
          return (
            <Text key={`s-${index}`} style={{ textDecorationLine: 'line-through', color: colors.muted }}>
              {inner}
            </Text>
          );
        }

        // Italic: *text*
        if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
          const inner = part.slice(1, -1);
          return (
            <Text key={`i-${index}`} style={{ fontStyle: 'italic', color: colors.text }}>
              {inner}
            </Text>
          );
        }

        // Inline Code: `code`
        if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
          const inner = part.slice(1, -1);
          const inlineBg = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)';
          return (
            <Text
              key={`c-${index}`}
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                backgroundColor: inlineBg,
                color: colors.primary2 || colors.primary,
                borderRadius: 5,
                paddingHorizontal: 5,
                paddingVertical: 1,
              }}
            >
              {inner}
            </Text>
          );
        }

        return <Text key={`t-${index}`}>{part}</Text>;
      })}
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 6,
    width: '100%',
  },
  paragraph: {
    fontSize: 13,
    lineHeight: 20,
  },
  heading: {
    fontWeight: '800',
    letterSpacing: -0.2,
    marginBottom: 2,
  },
  hr: {
    height: 1,
    marginVertical: 8,
    width: '100%',
  },
  blockquote: {
    borderLeftWidth: 3,
    paddingLeft: 11,
    paddingRight: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginVertical: 3,
    gap: 3,
  },
  blockquoteText: {
    fontSize: 12.5,
    lineHeight: 18.5,
    fontStyle: 'italic',
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginVertical: 1.5,
  },
  listPrefix: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '700',
    minWidth: 10,
  },
  listText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 20,
  },
  tableWrap: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
    marginVertical: 5,
    width: '100%',
  },
  tableScrollContent: {
    minWidth: '100%',
    flexGrow: 1,
  },
  tableInner: {
    minWidth: '100%',
    flex: 1,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minWidth: '100%',
  },
  tableCell: {
    paddingHorizontal: 11,
    paddingVertical: 7.5,
    minWidth: 86,
    maxWidth: 260,
    flexShrink: 0,
  },
  tableCellLast: {
    flexGrow: 1,
  },
  tableHeaderText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '800',
  },
  tableCellText: {
    fontSize: 12,
    lineHeight: 17.5,
  },
  codeBlockWrapper: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
    marginVertical: 5,
    width: '100%',
  },
  codeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  codeLangText: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  copyText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  codeScrollView: {
    width: '100%',
  },
  codeScrollContent: {
    padding: 11,
    minWidth: '100%',
  },
  codeText: {
    fontSize: 11.5,
    lineHeight: 17.5,
    fontFamily: Platform.select({
      web: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      default: 'monospace',
    }),
  },
});
