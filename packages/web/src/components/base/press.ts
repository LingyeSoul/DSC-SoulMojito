import { spring, scale, useShouldReduceMotion } from '@animate-ui/react/utils/motion'

/**
 * Press feedback for every button: a quick 0.97 scale on the spring shared by the app.
 * Under reduced motion the button still changes colour, but does not move.
 */
export const usePressFeedback = () => {
  const reduce = useShouldReduceMotion()
  return reduce
    ? { transition: spring.press }
    : {
        initial: false,
        animate: { transform: 'scale(1)' },
        whileTap: { transform: `scale(${scale.press})` },
        transition: spring.press,
      }
}