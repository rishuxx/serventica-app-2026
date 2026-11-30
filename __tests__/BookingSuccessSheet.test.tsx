import React from 'react';
import { Animated, TouchableOpacity } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { BookingSuccessSheet } from '../apps/customer/src/features/cart/components/BookingSuccessSheet';
import type { OrchestratedPaymentResult } from '../apps/customer/src/services/payment/PaymentOrchestrator';

jest.mock('../packages/design-system/src', () => ({ Fonts: {} }));

jest.mock('react-native', () => {
  const createAnimation = () => ({ start() {}, stop() {}, reset() {} });
  return {
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'TouchableOpacity',
    StyleSheet: { create: (styles: object) => styles },
    Platform: { OS: 'android' },
    Easing: { linear: () => {}, ease: () => {}, in: () => {}, out: () => {} },
    Animated: {
      View: 'AnimatedView',
      Value: class {
        interpolate() { return 0; }
      },
      timing: createAnimation,
      spring: createAnimation,
      parallel: createAnimation,
      sequence: createAnimation,
      loop: createAnimation,
    },
  };
});

const result: OrchestratedPaymentResult = {
  success: true,
  bookingId: 'booking-id',
  bookingNumber: 'SRV-1234',
  paymentId: 'payment-id',
  status: 'CAPTURED',
  paymentMethod: 'UPI',
  amount: 547,
  currency: 'INR',
};

let sheet: ReactTestRenderer.ReactTestRenderer | undefined;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Animated, 'timing').mockImplementation((_value, { duration }) => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    return {
      start: (callback) => {
        if (duration === 5000 && callback) {
          timeout = setTimeout(() => callback({ finished: true }), duration);
        }
      },
      stop: () => clearTimeout(timeout),
      reset: () => clearTimeout(timeout),
    };
  });
});

afterEach(() => {
  ReactTestRenderer.act(() => sheet?.unmount());
  sheet = undefined;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function showSuccess(onViewBooking = jest.fn()) {
  ReactTestRenderer.act(() => {
    sheet = ReactTestRenderer.create(
      <BookingSuccessSheet
        transactionResult={result}
        onClose={() => sheet?.unmount()}
        onViewBooking={onViewBooking}
      />,
    );
  });
  return onViewBooking;
}

test('opens the booking once after five seconds', () => {
  const openBooking = showSuccess();
  ReactTestRenderer.act(() => { jest.advanceTimersByTime(4999); });
  expect(openBooking).not.toHaveBeenCalled();

  ReactTestRenderer.act(() => { jest.advanceTimersByTime(1); });
  expect(openBooking).toHaveBeenCalledTimes(1);
});

test('View Booking opens immediately and does not open twice', () => {
  const openBooking = showSuccess();
  const viewButton = sheet!.root.findAllByType(TouchableOpacity)
    .find((button) => button.props.accessibilityLabel === 'View Booking')!;

  ReactTestRenderer.act(() => viewButton.props.onPress());
  expect(openBooking).toHaveBeenCalledTimes(1);

  ReactTestRenderer.act(() => { jest.advanceTimersByTime(5000); });
  expect(openBooking).toHaveBeenCalledTimes(1);
});

test('closing the sheet cancels automatic opening', () => {
  const openBooking = showSuccess();
  const closeButton = sheet!.root.findAllByType(TouchableOpacity)
    .find((button) => button.props.accessibilityLabel === 'Close')!;

  ReactTestRenderer.act(() => closeButton.props.onPress());
  sheet = undefined;
  ReactTestRenderer.act(() => { jest.advanceTimersByTime(5000); });
  expect(openBooking).not.toHaveBeenCalled();
});
