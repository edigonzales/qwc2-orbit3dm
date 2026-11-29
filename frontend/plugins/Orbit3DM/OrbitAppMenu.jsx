import AppMenu from 'qwc2/components/AppMenu';
import {setCurrentTask} from 'qwc2/actions/task';
import {setMenuMargin} from 'qwc2/actions/windows';
import {connect} from 'react-redux';

import {setOrbit3DMVisible} from './Orbit3DM';

// Optional TopBar binding for hosts that also offer Strassenbilder in AppMenu.
export default connect(state => ({
    currentTaskBlocked: state.task.blocked
}), dispatch => ({
    setCurrentTask: (id, ...args) => dispatch(id === 'Orbit3DM'
        ? setOrbit3DMVisible(true) : setCurrentTask(id, ...args)),
    setMenuMargin: (...args) => dispatch(setMenuMargin(...args))
}))(AppMenu.WrappedComponent);
