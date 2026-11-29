import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';
import * as React from 'react';

interface GymReminderProps {
  dayType: string;
  muscleFocus: string;
  exercises: string[];
  dateStr?: string;
}

export const GymReminderEmail = ({
  dayType = 'Pull Day',
  muscleFocus = 'Lat Width, Back Thickness, Biceps',
  exercises = ['1. Pull-Ups - 4xMax', '2. Barbell Curl - 4x8-15'],
  dateStr = 'Today',
}: GymReminderProps) => {
  return (
    <Html>
      <Head />
      <Preview>VIRA · Training Brief: {dayType} ({dateStr})</Preview>
      <Body style={main}>
        <Container style={container}>
          <div style={accentBar} />
          <Section style={inner}>
            <Row>
              <Column align="left">
                <Text style={wordmark}>VIRA</Text>
              </Column>
              <Column align="right">
                <span style={badge}>GYM BRIEFING</span>
              </Column>
            </Row>

            <Heading as="h1" style={h1}>
              {dayType} is laid out for {dateStr}.
            </Heading>
            <Text style={lead}>
              Good morning. Here is today’s movement plan so you can walk onto the floor calm, warmed up, and clear on what matters.
            </Text>

            <Section style={card}>
              <Text style={cardEyebrow}>TARGET FOCUS · {muscleFocus || 'Full Session'}</Text>
              {exercises.length > 0 ? (
                exercises.map((ex, i) => (
                  <Text key={i} style={rowItem}>
                    <strong style={rowIndex}>{String(i + 1).padStart(2, '0')}</strong> {ex.replace(/^\d+\.\s*/, '')}
                  </Text>
                ))
              ) : (
                <Text style={rowItem}>Recovery day — sleep, light steps, and mobility.</Text>
              )}
            </Section>

            <Section style={butlerNote}>
              <Text style={butlerLabel}>VIRA&apos;S NOTE</Text>
              <Text style={butlerCopy}>
                Warm up patiently, protect your joints on the heavier sets, and log anything that feels off so next week adjusts automatically.
              </Text>
            </Section>

            <Section style={{ marginTop: '20px' }}>
              <Button href="https://vira-two-tau.vercel.app/gym" style={ctaButton}>
                Open Gym OS →
              </Button>
            </Section>

            <Hr style={hr} />
            <Text style={footer}>VIRA · Personal Chief of Staff · Asia/Kolkata</Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
};

const main = {
  backgroundColor: '#F2F4F7',
  padding: '28px 12px',
  fontFamily:
    '-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,Helvetica,Arial,sans-serif',
};

const container = {
  backgroundColor: '#FFFFFF',
  margin: '0 auto',
  borderRadius: '22px',
  border: '1px solid #E3E8EF',
  boxShadow: '0 14px 36px -14px rgba(15, 23, 42, 0.09)',
  maxWidth: '600px',
  overflow: 'hidden',
};

const accentBar = {
  height: '4px',
  width: '100%',
  backgroundColor: '#059669',
};

const inner = {
  padding: '24px 26px',
};

const wordmark = {
  margin: '0',
  fontSize: '14px',
  fontWeight: '800',
  letterSpacing: '0.18em',
  color: '#0F172A',
};

const badge = {
  display: 'inline-block',
  backgroundColor: '#ECFDF5',
  color: '#047857',
  border: '1px solid #A7F3D0',
  borderRadius: '999px',
  padding: '4px 11px',
  fontSize: '10.5px',
  fontWeight: '700',
  letterSpacing: '0.07em',
};

const h1 = {
  margin: '18px 0 8px',
  fontSize: '23px',
  lineHeight: '1.25',
  fontWeight: '700',
  color: '#0F172A',
};

const lead = {
  margin: '0 0 18px',
  fontSize: '15px',
  lineHeight: '1.65',
  color: '#334155',
};

const card = {
  backgroundColor: '#F8FAFC',
  border: '1px solid #E6EBF2',
  borderRadius: '16px',
  padding: '16px 18px',
};

const cardEyebrow = {
  margin: '0 0 10px',
  fontSize: '10.5px',
  fontWeight: '700',
  letterSpacing: '0.08em',
  color: '#64748B',
};

const rowItem = {
  margin: '8px 0',
  fontSize: '14px',
  lineHeight: '1.5',
  color: '#0F172A',
};

const rowIndex = {
  color: '#059669',
  marginRight: '8px',
};

const butlerNote = {
  marginTop: '16px',
  backgroundColor: '#F0FDF4',
  border: '1px solid #BBF7D0',
  borderRadius: '14px',
  padding: '14px 16px',
};

const butlerLabel = {
  margin: '0 0 4px',
  fontSize: '10px',
  fontWeight: '700',
  letterSpacing: '0.08em',
  color: '#047857',
};

const butlerCopy = {
  margin: '0',
  fontSize: '13.5px',
  lineHeight: '1.58',
  color: '#1E293B',
};

const ctaButton = {
  backgroundColor: '#0F172A',
  color: '#FFFFFF',
  borderRadius: '999px',
  padding: '11px 22px',
  fontSize: '13.5px',
  fontWeight: '600',
  textDecoration: 'none',
};

const hr = {
  borderColor: '#E8EDF4',
  margin: '24px 0 14px',
};

const footer = {
  margin: '0',
  fontSize: '11px',
  color: '#94A3B8',
};

export default GymReminderEmail;
